// THE catalogue of storage operations (storage plugins design, "Storage contract"): every write a user action performs, plus the reads
// a remote peer needs and `capabilities`. Each one has a typed input, a typed result (the port's) and a schema number. Inputs are
// closed (an unknown field is refused) and bounded by the limits the code enforces; `max: null` = the code has no limit today.
// Delivery metadata (command/application marker, hop count) is NOT here: it belongs to the envelope of the wrappers.
import type { BackendCapabilities } from '../backend/capabilities.js';
import type { CreateTaskInput, ListQuery, TaskBackend, TextChange } from '../backend/TaskBackend.js';
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_COUNT } from '../tasks/commentAttachments.js';
import type { CommentAttachment } from '../tasks/commentAttachments.js';
import { SHAREABLE_CONFIG_KEYS } from '../config/configSections.js';
import type { ShareableConfig } from '../config/configSections.js';
import { IDEMPOTENCY_KEY_MAX, IDEMPOTENCY_KEY_MIN, IDEMPOTENCY_KEY_PATTERN } from './idempotencyKey.js';
import { COMMENT_AUTHOR_MAX, COMMENT_TEXT_MAX } from '../tasks/taskComments.js';
import { ASSIGNEE_MAX, HOLDER_PID_MAX, HOLDER_TEXT_MAX, PRIORITY_MAX, REQUESTER_MAX } from '../tasks/taskFields.js';
import type { ClaimHolder, GoneHolder } from '../tasks/taskFields.js';
import { LINK_TYPES } from '../store/TaskStore.js';
import type { LinkType } from '../store/TaskStore.js';

type None = Record<string, never>;
type Id = { id: string };
type Revision = { expectedRevision?: string };

/** The statuses, types and priorities of a project, as a peer compares them. */
export interface ProjectSettings {
	statuses: { name: string; terminal: boolean; default: boolean }[];
	types: string[];
	priorities: string[];
}

/** The input of every operation. */
export interface OperationInputs {
	capabilities: None;
	/** Not a call of the port: answered from the project's config by whoever opened it. */
	projectSettings: None;
	list: None;
	listPage: ListQuery;
	get: Id;
	getMany: { ids: string[] };
	findByPrefix: { prefix: string };
	resolve: { prefix: string };
	listLabels: None;
	getLinks: Id;
	getLinksLenient: Id;
	getOpenBlockers: Id & { terminalStatuses: string[] };
	getUnblockedBy: { blockerId: string; terminalStatuses: string[] };
	getChildren: Id;
	getTree: Id;
	getForest: { parentId?: string };
	getDescendants: Id;
	getFullTree: Id;
	getAncestors: Id;
	prepare: { priority?: boolean };
	create: Omit<CreateTaskInput, 'createdAt'> & { idempotencyKey?: string };
	updateStatus: Id & Revision & { status: string };
	setText: Id & Revision & TextChange;
	setType: Id & Revision & { type: string };
	clearType: Id & Revision;
	addLabel: Id & Revision & { label: string };
	removeLabel: Id & Revision & { label: string };
	setMeta: Id & Revision & { key: string; value: string };
	removeMeta: Id & Revision & { key: string };
	setParent: Id & Revision & { parentId: string };
	removeParent: Id & Revision;
	addLink: Id & Revision & { type: LinkType; targetId: string };
	removeLink: Id & Revision & { type: LinkType; targetId: string };
	addComment: Id & Revision & { text: string; author?: string; attachments?: CommentAttachment[] };
	editComment: Id & Revision & { commentId: string; text: string };
	removeComment: Id & Revision & { commentId: string };
	setPriority: Id & Revision & { priority: string };
	clearPriority: Id & Revision;
	setAssignee: Id & Revision & { assignee: string; expected?: string | null };
	clearAssignee: Id & Revision;
	claim: Id &
		Revision & {
			claimedBy: string;
			leaseUntil: string;
			now: string;
			holder?: ClaimHolder;
			goneHolder?: GoneHolder;
			force?: boolean;
			renew?: boolean;
		};
	release: Id & Revision & { claimedBy?: string; force?: boolean };
	addAttachments: Id & Revision & { attachments: CommentAttachment[] };
	deleteTasks: { ids: string[]; expectedRevision?: string };
	syncLabels: { dryRun?: boolean };
	/** `task config sync`: the shareable config of the sender. An absent key removes that key on the receiver. */
	syncConfig: { config: ShareableConfig };
}

export type OperationName = keyof OperationInputs;

/** The result of an operation: what the port answers (`eventsBy` on every write); `capabilities` answers the declaration. */
export type OperationResult<N extends OperationName> = N extends 'capabilities'
	? BackendCapabilities
	: N extends 'projectSettings'
		? ProjectSettings
		: N extends keyof TaskBackend
			? NonNullable<TaskBackend[N]> extends (...args: never[]) => Promise<infer R>
				? R
				: never
			: never;

// Not operations of the catalogue: `kind` is no call, `createMigrated` belongs to `task migrate` only, `setTitle`/`setDescription` are
// the two halves of `setText`, `deleteTask` is `deleteTasks` of one. The compiler refuses a port member that is in neither list.
type NotListed = 'kind' | 'createMigrated' | 'setTitle' | 'setDescription' | 'deleteTask';
type Missing = Exclude<keyof TaskBackend, NotListed | OperationName>;
const PORT_COVERED: [Missing] extends [never] ? true : Missing = true;
void PORT_COVERED;

/** The shape of one field. `max` / `maxItems` `null`: no limit is enforced by the code today. */
export type FieldSpec = { optional?: boolean; nullable?: boolean } & (
	| { type: 'string'; min?: number; max: number | null; pattern?: RegExp }
	| { type: 'strings'; maxItems: number | null; max: number | null }
	| { type: 'integer'; min: number; max: number | null }
	| { type: 'boolean' }
	/** Any JSON value: validated as a whole by whoever applies it. */
	| { type: 'json' }
	| { type: 'enum'; values: readonly string[] }
	| { type: 'attachments'; maxItems: number; maxBytes: number }
	| { type: 'object'; fields: Readonly<Record<string, FieldSpec>> }
);

export interface OperationSpec {
	/** Frozen with its effect: a behaviour change is a new number. */
	schema: number;
	effect: 'read' | 'write';
	input: Readonly<Record<string, FieldSpec>>;
}

const optional = (spec: FieldSpec): FieldSpec => ({ ...spec, optional: true });
const string = (max: number | null = null): FieldSpec => ({ type: 'string', max });
const strings: FieldSpec = { type: 'strings', maxItems: null, max: null };
const boolean: FieldSpec = { type: 'boolean' };
const attachments: FieldSpec = { type: 'attachments', maxItems: ATTACHMENT_MAX_COUNT, maxBytes: ATTACHMENT_MAX_BYTES };
const holder: FieldSpec = {
	type: 'object',
	fields: {
		host: string(HOLDER_TEXT_MAX),
		machineId: optional(string(HOLDER_TEXT_MAX)),
		pid: optional({ type: 'integer', min: 1, max: HOLDER_PID_MAX }),
		procStart: optional(string(HOLDER_TEXT_MAX)),
		sessionId: optional(string(HOLDER_TEXT_MAX)),
	},
};

const read = (input: OperationSpec['input'] = {}): OperationSpec => ({ schema: 1, effect: 'read', input });
const write = (input: OperationSpec['input']): OperationSpec => ({ schema: 1, effect: 'write', input });
/** A write on one existing task. */
const change = (input: OperationSpec['input'] = {}): OperationSpec =>
	write({ id: string(), expectedRevision: optional(string()), ...input });
/** Schema 2: the message of the operation may come with files (actorMessage.ts). */
const withFiles = (spec: OperationSpec): OperationSpec => ({ ...spec, schema: 2 });
const link = change({ type: { type: 'enum', values: LINK_TYPES }, targetId: string() });

export const OPERATION_CATALOGUE: Readonly<Record<OperationName, OperationSpec>> = Object.freeze({
	capabilities: read(),
	projectSettings: read(),
	list: read(),
	listPage: read({
		parentId: { type: 'string', max: null, optional: true, nullable: true },
		statusIn: optional(strings),
		text: optional(string()),
		limit: optional({ type: 'integer', min: 1, max: null }),
		cursor: optional(string()),
	}),
	get: read({ id: string() }),
	getMany: read({ ids: strings }),
	findByPrefix: read({ prefix: string() }),
	resolve: read({ prefix: string() }),
	listLabels: read(),
	getLinks: read({ id: string() }),
	getLinksLenient: read({ id: string() }),
	getOpenBlockers: read({ id: string(), terminalStatuses: strings }),
	getUnblockedBy: read({ blockerId: string(), terminalStatuses: strings }),
	getChildren: read({ id: string() }),
	getTree: read({ id: string() }),
	getForest: read({ parentId: optional(string()) }),
	getDescendants: read({ id: string() }),
	getFullTree: read({ id: string() }),
	getAncestors: read({ id: string() }),
	prepare: read({ priority: optional(boolean) }),
	create: withFiles(
		write({
			title: string(),
			status: string(),
			parentId: optional(string()),
			description: optional(string()),
			priority: optional(string(PRIORITY_MAX)),
			requester: optional(string(REQUESTER_MAX)),
			notBefore: optional(string()),
			attachments: optional(attachments),
			idempotencyKey: optional({
				type: 'string',
				min: IDEMPOTENCY_KEY_MIN,
				max: IDEMPOTENCY_KEY_MAX,
				pattern: IDEMPOTENCY_KEY_PATTERN,
			}),
		})
	),
	updateStatus: change({ status: string() }),
	setText: change({ title: optional(string()), description: optional(string()) }),
	setType: change({ type: string() }),
	clearType: change(),
	addLabel: change({ label: string() }),
	removeLabel: change({ label: string() }),
	setMeta: change({ key: string(), value: string() }),
	removeMeta: change({ key: string() }),
	setParent: change({ parentId: string() }),
	removeParent: change(),
	addLink: link,
	removeLink: link,
	addComment: withFiles(
		change({
			text: string(COMMENT_TEXT_MAX),
			author: optional(string(COMMENT_AUTHOR_MAX)),
			attachments: optional(attachments),
		})
	),
	editComment: change({ commentId: string(), text: string(COMMENT_TEXT_MAX) }),
	removeComment: change({ commentId: string() }),
	setPriority: change({ priority: string(PRIORITY_MAX) }),
	clearPriority: change(),
	setAssignee: {
		...change({
			assignee: string(ASSIGNEE_MAX),
			expected: { type: 'string', max: ASSIGNEE_MAX, optional: true, nullable: true },
		}),
		schema: 2,
	},
	clearAssignee: { ...change(), schema: 2 },
	// The closed field names are those the signed actor declarations allow: `claimedBy` / `leaseUntil` of a claim are the assignee and
	// its lease end. A new schema number is a new rule (claim 4, release 4, setAssignee 2, clearAssignee 2): a node with an older task
	// keeps the message waiting, and a message of an older number is applied with its old rules (OperationStamp.legacyAssignment).
	claim: {
		...change({
			claimedBy: string(ASSIGNEE_MAX),
			leaseUntil: string(),
			now: string(),
			holder: optional(holder),
			goneHolder: optional({
				type: 'object',
				fields: {
					pid: { type: 'integer', min: 1, max: HOLDER_PID_MAX },
					procStart: optional(string(HOLDER_TEXT_MAX)),
				},
			}),
			force: optional(boolean),
			renew: optional(boolean),
		}),
		schema: 4,
	},
	release: { ...change({ claimedBy: optional(string(ASSIGNEE_MAX)), force: optional(boolean) }), schema: 4 },
	addAttachments: withFiles(change({ attachments })),
	deleteTasks: write({ ids: strings, expectedRevision: optional(string()) }),
	syncLabels: write({ dryRun: optional(boolean) }),
	syncConfig: write({
		config: {
			type: 'object',
			fields: Object.fromEntries(SHAREABLE_CONFIG_KEYS.map(key => [key, optional({ type: 'json' })])),
		},
	}),
});

/** An input that does not have the shape of its operation. */
export class OperationInputError extends Error {
	constructor(
		readonly operation: OperationName,
		readonly field: string,
		reason: string
	) {
		super(`${operation}${field === '' ? '' : `.${field}`}: ${reason}`);
		this.name = 'OperationInputError';
	}
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Why a text does not fit, or undefined. The length is that of the trimmed text, as the rules that store it count it. */
function textProblem(value: unknown, max: number | null, min = 0): string | undefined {
	if (typeof value !== 'string') return 'must be a text';
	const { length } = value.trim();
	if (max !== null && length > max) return `has ${length} characters, the maximum is ${max}`;
	return length < min ? `has ${length} characters, the minimum is ${min}` : undefined;
}

/** Why `value` does not fit `spec`, or undefined. */
function problemOf(spec: FieldSpec, value: unknown): string | undefined {
	if (value === null) return spec.nullable === true ? undefined : 'must not be null';
	switch (spec.type) {
		case 'json':
			return undefined;
		case 'string': {
			const problem = textProblem(value, spec.max, spec.min);
			if (problem !== undefined || spec.pattern === undefined) return problem;
			return spec.pattern.test(value as string) ? undefined : `does not match ${String(spec.pattern)}`;
		}
		case 'strings':
			if (!Array.isArray(value)) return 'must be a list of texts';
			if (spec.maxItems !== null && value.length > spec.maxItems) return `holds more than ${spec.maxItems} items`;
			return value.map(item => textProblem(item, spec.max)).find(problem => problem !== undefined);
		case 'integer':
			if (!Number.isSafeInteger(value) || (value as number) < spec.min) {
				return `must be a whole number from ${spec.min}`;
			}
			return spec.max !== null && (value as number) > spec.max ? `must be at most ${spec.max}` : undefined;
		case 'boolean':
			return typeof value === 'boolean' ? undefined : 'must be true or false';
		case 'enum':
			return spec.values.includes(value as string)
				? undefined
				: `must be one of ${spec.values.join(', ')} (found ${JSON.stringify(value)})`;
		case 'attachments': {
			if (!Array.isArray(value)) return 'must be a list of files';
			if (value.length > spec.maxItems) return `holds more than ${spec.maxItems} files`;
			const fits = value.every(
				file =>
					isObject(file) && file['bytes'] instanceof Uint8Array && file['bytes'].byteLength <= spec.maxBytes
			);
			return fits ? undefined : `each file needs its bytes, at most ${spec.maxBytes}`;
		}
		case 'object': {
			if (!isObject(value)) return 'must be an object';
			const found = firstProblem(spec.fields, value);
			return found === undefined ? undefined : `${found.field}: ${found.reason}`;
		}
	}
}

function firstProblem(
	fields: Readonly<Record<string, FieldSpec>>,
	input: Record<string, unknown>
): { field: string; reason: string } | undefined {
	for (const field of Object.keys(input)) {
		if (!Object.hasOwn(fields, field)) return { field, reason: 'is not a field of this input' };
	}
	for (const [field, spec] of Object.entries(fields)) {
		const value = input[field];
		if (value === undefined) {
			if (spec.optional !== true) return { field, reason: 'is required' };
			continue;
		}
		const reason = problemOf(spec, value);
		if (reason !== undefined) return { field, reason };
	}
	return undefined;
}

/** Refuses an input that is not exactly what the operation takes (shape and bounds only: the domain rules stay the storage's). */
export function checkOperationInput(operation: OperationName, input: unknown): void {
	if (!isObject(input)) throw new OperationInputError(operation, '', 'the input must be an object');
	const found = firstProblem(OPERATION_CATALOGUE[operation].input, input);
	if (found !== undefined) throw new OperationInputError(operation, found.field, found.reason);
}
