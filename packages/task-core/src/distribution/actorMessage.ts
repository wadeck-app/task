// THE message an actor receives, written once for both ends: the command line `task <operation> [-v <schema>] [-c <config hash>]
// -p <project name>` (matched by the allow patterns) and `stdin`, the JSON input of that catalogue operation.
import { OPERATION_CATALOGUE, checkOperationInput } from '../operations/catalogue.js';
import type { OperationInputs, OperationName } from '../operations/catalogue.js';
import {
	ACTOR_ID_FIELDS,
	ACTOR_INPUT_MAX_BYTES,
	ACTOR_MAX_DELETE_IDS,
	ACTOR_UNCARRIED_FIELDS,
	decodeActorPayload,
	toActorWire,
} from './actorWire.js';
import { encodeWireName } from './attachmentWire.js';
import type { MessageFile } from './attachmentWire.js';
import { checkAttachments } from '../tasks/commentAttachments.js';
import type { CommentAttachment } from '../tasks/commentAttachments.js';

export { ACTOR_INPUT_MAX_BYTES, ACTOR_MAX_DELETE_IDS } from './actorWire.js';

/** A full id as an allow pattern takes it (type `name`): never a path, a prefix or `KEY-n`. */
const ACTOR_ID_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;

/** The writes a message may carry. Label sync is not carried. */
export const ACTOR_OPERATIONS = [
	'create',
	'updateStatus',
	'setText',
	'setType',
	'clearType',
	'addLabel',
	'removeLabel',
	'setMeta',
	'removeMeta',
	'setParent',
	'removeParent',
	'addLink',
	'removeLink',
	'addComment',
	'editComment',
	'removeComment',
	'setPriority',
	'clearPriority',
	'setAssignee',
	'clearAssignee',
	'claim',
	'release',
	'deleteTasks',
	'syncConfig',
	'addAttachments',
] as const satisfies readonly OperationName[];

export type ActorOperationName = (typeof ACTOR_OPERATIONS)[number];

/** The operations whose message may come with files. */
export const ACTOR_FILE_OPERATIONS: ReadonlySet<string> = new Set(['create', 'addComment', 'addAttachments']);

/** The project names a sender may write in a command: what the `name(dot,max=128)` type of an allow pattern matches. */
export const ACTOR_PROJECT_NAME_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;

/** A message this node refuses to build: nothing was sent. */
export class ActorMessageError extends Error {
	constructor(
		message: string,
		readonly hint: string
	) {
		super(message);
		this.name = 'ActorMessageError';
	}
}

export interface ActorCommand {
	operation: string;
	project: string;
	/** The schema number of the operation the sender wrote the input for. */
	schema: number;
	/** The hash of the sender's shareable config; absent from a message that carries none. */
	configHash?: string;
}

const COMMAND = /^task ([A-Za-z]{1,32})(?: -v ([1-9]\d{0,2}))?(?: -c ([0-9a-f]{12}))? -p (\P{Cc}{1,200})$/u;

export function parseActorCommand(command: string): ActorCommand | undefined {
	const match = COMMAND.exec(command);
	if (match === null) return undefined;
	const [, operation, schema, configHash, project] = match;
	return {
		operation: operation!,
		project: project!,
		schema: schema === undefined ? 1 : Number(schema),
		...(configHash === undefined ? {} : { configHash }),
	};
}

/** The ids a payload names: full ids of stored tasks and comments, never a path, a prefix or `KEY-n`. */
function namedIds(input: Record<string, unknown>): unknown[] {
	const ids = ACTOR_ID_FIELDS.flatMap(field => (field in input ? [input[field]] : []));
	return Array.isArray(input['ids']) ? [...ids, ...(input['ids'] as unknown[])] : ids;
}

/** What a well-shaped payload still may not carry, as a sentence; undefined when a message can hold it. */
export function actorPayloadProblem(operation: ActorOperationName, input: Record<string, unknown>): string | undefined {
	for (const field of ACTOR_UNCARRIED_FIELDS) {
		if (field in input) return `${operation}.${field}: not carried by a message`;
	}
	for (const id of namedIds(input)) {
		if (typeof id !== 'string' || !ACTOR_ID_PATTERN.test(id)) {
			return `${operation}: every id must be a full task id (${String(ACTOR_ID_PATTERN)})`;
		}
	}
	const { ids } = input;
	if (Array.isArray(ids) && (ids.length === 0 || ids.length > ACTOR_MAX_DELETE_IDS)) {
		return `${operation}.ids: give 1 to ${ACTOR_MAX_DELETE_IDS} ids`;
	}
	return undefined;
}

/**
 * JSON with DEL, the C1 controls and the bidirectional controls written as \uXXXX: the delivering layer refuses them raw
 * (JSON.stringify escapes the C0 controls only). They can only be inside strings, so the value read back is the same.
 */
function deliverableJson(value: unknown): string {
	return JSON.stringify(value).replace(
		/[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
		char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
	);
}

/** The message of one operation, validated as the actor will validate it; absent fields are left out. Files go beside `stdin`. */
export function encodeActorMessage<N extends ActorOperationName>(
	operation: N,
	input: OperationInputs[N],
	project: string,
	configHash: string
): { command: string; stdin: string; files?: MessageFile[] } {
	const refuse = (message: string, hint: string): never => {
		throw new ActorMessageError(`${message}. Nothing was sent.`, hint);
	};
	if (!(ACTOR_OPERATIONS as readonly string[]).includes(operation)) {
		return refuse(
			`the operation "${operation}" cannot be distributed`,
			'Run it on a project with the local storage.'
		);
	}
	if (!ACTOR_PROJECT_NAME_PATTERN.test(project)) {
		return refuse(
			`the project name ${JSON.stringify(project)} cannot be written in a command`,
			`Rename the project (project CLI) to 1 to 128 letters, digits, "_", "." or "-", not starting with "." or "-", on every node.`
		);
	}
	const fields = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
	checkOperationInput(operation, fields);
	const attachments = (fields['attachments'] ?? []) as CommentAttachment[];
	delete fields['attachments'];
	checkAttachments(attachments);
	const files = attachments.map(a => ({ name: encodeWireName(a.name, a.alt), bytes: a.bytes }));
	const problem = actorPayloadProblem(operation, fields);
	if (problem !== undefined) return refuse(problem, 'Name full task ids and leave revisions out.');
	const wire = toActorWire(operation, fields);
	const decoded = decodeActorPayload(operation, wire);
	if ('problem' in decoded) return refuse(decoded.problem, 'Shorten the text.');
	const stdin = deliverableJson(wire);
	const bytes = Buffer.byteLength(stdin, 'utf8');
	if (bytes > ACTOR_INPUT_MAX_BYTES) {
		return refuse(
			`the message of ${operation} has ${bytes} bytes, the limit is ${ACTOR_INPUT_MAX_BYTES}`,
			'Shorten the text, or split the operation.'
		);
	}
	// Without files, a create or a comment is what schema 1 wrote: a node on an older task still applies it.
	const schema =
		files.length === 0 && ACTOR_FILE_OPERATIONS.has(operation) ? 1 : OPERATION_CATALOGUE[operation].schema;
	return {
		command: `task ${operation} -v ${schema} -c ${configHash} -p ${project}`,
		stdin,
		...(files.length === 0 ? {} : { files }),
	};
}
