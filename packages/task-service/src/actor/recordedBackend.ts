// The port as an actor uses it: every write carries the stamp of the message, ids are exact, and the reads made before the first
// write are recorded. A replay answers those reads from the record, so the use case sees the state the first attempt saw and builds
// the same events, while the stamped writes recognise their own effect.
import { TaskNotFoundError } from '@wadeck-app/task-core';
import type { OperationStamp, TaskBackend, TaskRecord } from '@wadeck-app/task-core';

/** Read key (method and arguments) -> what the read answered before the first write. JSON data only. */
export type RecordedReads = Record<string, { value?: unknown }>;

/** Position of the options argument of each write of the port that an actor operation can reach. */
const WRITE_OPTIONS: Partial<Record<keyof TaskBackend, number>> = {
	create: 1,
	updateStatus: 2,
	setText: 2,
	setType: 2,
	clearType: 1,
	addLabel: 2,
	removeLabel: 2,
	setMeta: 3,
	removeMeta: 2,
	setPriority: 2,
	clearPriority: 1,
	setAssignee: 2,
	clearAssignee: 1,
	// The claim takes its stamp inside its request.
	claim: 1,
	release: 1,
	setParent: 2,
	removeParent: 1,
	addLink: 3,
	removeLink: 3,
	addComment: 2,
	editComment: 3,
	removeComment: 2,
	addAttachments: 2,
	deleteTasks: 1,
};

// `syncConfig` is no storage write: it is applied on the config file (applyConfigSync).
const READS: ReadonlySet<string> = new Set([
	'list',
	'listPage',
	'get',
	'getMany',
	'findByPrefix',
	'resolve',
	'listLabels',
	'getLinks',
	'getLinksLenient',
	'getOpenBlockers',
	'getUnblockedBy',
	'getChildren',
	'getTree',
	'getForest',
	'getDescendants',
	'getFullTree',
	'getAncestors',
	'prepare',
]);

export interface RecordedBackendOptions {
	stamp: OperationStamp;
	/** The record of an earlier attempt at this message, when there is one. */
	saved?: RecordedReads;
	/** Saves the record. Awaited once, before the first write; a failure means nothing is written. */
	beforeFirstWrite: (reads: RecordedReads) => void;
}

type Method = (...args: unknown[]) => Promise<unknown>;

export function recordedBackend(backend: TaskBackend, options: RecordedBackendOptions): TaskBackend {
	const reads: RecordedReads = { ...options.saved };
	let writing = false;

	const call = (name: string, args: unknown[]): Promise<unknown> =>
		(Reflect.get(backend, name) as Method).apply(backend, args);

	const read = async (name: string, args: unknown[]): Promise<unknown> => {
		let value: unknown;
		const key = JSON.stringify([name, ...args]);
		if (!writing && Object.hasOwn(reads, key)) {
			value = structuredClone(reads[key]!.value);
		} else {
			value = await call(name, args);
			if (!writing) reads[key] = { value: value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as unknown) };
		}
		// A message names full ids: what resolves to another task was a prefix or a KEY-n.
		if ((name === 'resolve' || name === 'findByPrefix') && (value as TaskRecord).id !== args[0]) {
			throw new TaskNotFoundError(String(args[0]));
		}
		return value;
	};

	const write = async (name: string, at: number, args: unknown[]): Promise<unknown> => {
		// Only the preview of a replaced comment text survives a write: what the event says is read before it.
		const before =
			name === 'editComment' ? ((await read('get', [args[0]])) as TaskRecord).comments?.find(c => c.id === args[1]) : undefined;
		if (!writing) {
			options.beforeFirstWrite(reads);
			writing = true;
		}
		const stamped = [...args];
		while (stamped.length < at) stamped.push(undefined);
		stamped[at] = { ...(stamped[at] as object | undefined), stamp: options.stamp };
		const result = (await call(name, stamped)) as Record<string, unknown>;
		if (before !== undefined) {
			const { comment } = result as { comment: { text: string } };
			return { ...result, oldText: before.text, changed: before.text !== comment.text };
		}
		if (name === 'deleteTasks') {
			// A replay deletes what is left; the operation deleted what was there when it first started.
			const present = reads[JSON.stringify(['list'])]?.value as TaskRecord[] | undefined;
			const ids = args[0] as string[];
			return present === undefined ? result : { ...result, deleted: ids.filter(id => present.some(t => t.id === id)) };
		}
		return result;
	};

	return new Proxy(backend, {
		get(target, property) {
			const value = Reflect.get(target, property) as unknown;
			if (typeof property !== 'string' || typeof value !== 'function') return value;
			const at = WRITE_OPTIONS[property as keyof TaskBackend];
			if (at !== undefined) return (...args: unknown[]) => write(property, at, args);
			if (READS.has(property)) return (...args: unknown[]) => read(property, args);
			// Anything else would be a write without the stamp: refused rather than made twice on a replay.
			return () => Promise.reject(new Error(`the actor does not call "${property}" of a storage`));
		},
	});
}
