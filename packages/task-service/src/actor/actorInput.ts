// The payload of an actor message: the JSON input of ONE catalogue operation, validated again here whatever the sender checked.
import { IMPOSED_TARGET_PATTERN, OPERATION_CATALOGUE, checkOperationInput } from '@wadeck-app/task-core';
import type { OperationInputs, OperationName } from '@wadeck-app/task-core';

/** The largest payload read (the size task asks of the delivering layer). */
export const ACTOR_INPUT_MAX_BYTES = 65536;
/** The largest id set of one message. */
export const ACTOR_MAX_DELETE_IDS = 500;

/** The writes an actor message may carry. `claim`, `release`, attachments and label sync are not carried yet. */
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
	'deleteTasks',
] as const satisfies readonly OperationName[];

export type ActorOperationName = (typeof ACTOR_OPERATIONS)[number];

export type ParsedActorInput = {
	[N in ActorOperationName]: { operation: N; input: OperationInputs[N] };
}[ActorOperationName];

/** The message is wrong: it is committed as refused, sending it again cannot help. */
export class ActorRefusedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ActorRefusedError';
	}
}

/** This node cannot apply it now (configuration, version): it stays at the head of the queue. */
export class ActorUnavailableError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ActorUnavailableError';
	}
}

/** The ids a message names: full ids of stored tasks and comments, never a path, a prefix or `KEY-n`. */
function namedIds(input: Record<string, unknown>): unknown[] {
	const ids = ['id', 'parentId', 'targetId', 'commentId'].flatMap(field => (field in input ? [input[field]] : []));
	return Array.isArray(input['ids']) ? [...ids, ...(input['ids'] as unknown[])] : ids;
}

export function parseActorInput(operation: string, stdin: string): ParsedActorInput {
	if (!Object.hasOwn(OPERATION_CATALOGUE, operation)) {
		throw new ActorUnavailableError(`unknown operation "${operation.slice(0, 40)}": update task on this node`);
	}
	if (!(ACTOR_OPERATIONS as readonly string[]).includes(operation)) {
		throw new ActorRefusedError(`the operation "${operation}" is not carried by the actor`);
	}
	if (Buffer.byteLength(stdin, 'utf8') > ACTOR_INPUT_MAX_BYTES) {
		throw new ActorRefusedError(`the payload is over ${ACTOR_INPUT_MAX_BYTES} bytes`);
	}
	let input: unknown;
	try {
		input = JSON.parse(stdin);
	} catch {
		// The parse error would quote the payload.
		throw new ActorRefusedError('the payload is not JSON');
	}
	checkOperationInput(operation as ActorOperationName, input);
	const fields = input as Record<string, unknown>;
	for (const field of ['attachments', 'expectedRevision']) {
		if (field in fields) throw new ActorRefusedError(`${operation}.${field}: not carried by the actor`);
	}
	for (const id of namedIds(fields)) {
		if (typeof id !== 'string' || !IMPOSED_TARGET_PATTERN.test(id)) {
			throw new ActorRefusedError(`${operation}: every id must be a full task id (${String(IMPOSED_TARGET_PATTERN)})`);
		}
	}
	const { ids } = fields;
	if (Array.isArray(ids) && (ids.length === 0 || ids.length > ACTOR_MAX_DELETE_IDS)) {
		throw new ActorRefusedError(`${operation}.ids: give 1 to ${ACTOR_MAX_DELETE_IDS} ids`);
	}
	return { operation, input: fields } as unknown as ParsedActorInput;
}
