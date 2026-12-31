// The compound operations of the port, written once: ONE storage operation per user action. A storage that needs several writes for
// one (every one does today) makes them here and says exactly what it did not write.
import type { CommentAttachment } from '../tasks/commentAttachments.js';
import { NOT_BEFORE_META_KEY, REQUESTER_META_KEY } from '../tasks/taskFields.js';
import { PartialWriteError, UnsupportedByBackendError } from './backendErrors.js';
import type { BackendCapabilities, BackendKind } from './capabilities.js';
import type {
	BackendDeleteResult,
	CreateTaskInput,
	TaskBackend,
	TextChange,
	VersionedRecord,
	WriteOptions,
	WrittenRecord,
} from './TaskBackend.js';

export type CreateStepName = 'requester' | 'priority' | 'notBefore' | 'attachments';

/** What a step writes on: the port of a backend, or the local store (same method names, synchronous). */
export interface CreateStepTarget {
	setMeta(id: string, key: string, value: string): unknown;
	setPriority?(id: string, priority: string): unknown;
	addAttachments?(id: string, attachments: readonly CommentAttachment[]): unknown;
}

export interface CreateStep {
	step: CreateStepName;
	/** What the step stores, for messages. */
	what: string;
	/** The command that writes it, for a task that exists. */
	repair: (id: string) => string;
	run: (target: CreateStepTarget, id: string) => unknown;
}

/** The writes of a create after the task itself, in the order they are made. */
export function createSteps(input: CreateTaskInput): CreateStep[] {
	const { requester, priority, notBefore, attachments = [] } = input;
	const steps: CreateStep[] = [];
	if (requester !== undefined) {
		steps.push({
			step: 'requester',
			what: 'requester',
			repair: id => `task set-meta ${id} ${REQUESTER_META_KEY} "${requester}"`,
			run: (target, id) => target.setMeta(id, REQUESTER_META_KEY, requester),
		});
	}
	if (priority !== undefined) {
		steps.push({
			step: 'priority',
			what: 'priority',
			repair: id => `task set-priority ${id} ${priority}`,
			run: (target, id) => target.setPriority!(id, priority),
		});
	}
	if (notBefore !== undefined) {
		steps.push({
			step: 'notBefore',
			what: 'not-before date',
			repair: id => `task set-not-before ${id} ${notBefore}`,
			run: (target, id) => target.setMeta(id, NOT_BEFORE_META_KEY, notBefore),
		});
	}
	if (attachments.length > 0) {
		steps.push({
			step: 'attachments',
			what: 'attachments',
			repair: id => `task attach ${id} <file>...`,
			run: (target, id) => target.addAttachments!(id, attachments),
		});
	}
	return steps;
}

/** The input without the fields written by the steps. */
export function plainCreateInput(input: CreateTaskInput): CreateTaskInput {
	const { priority: _p, requester: _r, notBefore: _n, attachments: _a, ...base } = input;
	return base;
}

/** Refuses, before anything is written, a create carrying a field the storage cannot hold. */
export function assertCreateSupported(
	kind: BackendKind,
	capabilities: BackendCapabilities,
	input: CreateTaskInput
): void {
	const refuse = (capability: 'meta' | 'priority' | 'taskAttachments', what: string): never => {
		throw new UnsupportedByBackendError(
			kind,
			`create with ${what}`,
			capability,
			`The ${kind} storage cannot hold ${what}: create the task without it. Nothing was created.`
		);
	};
	if ((input.requester !== undefined || input.notBefore !== undefined) && !capabilities.meta) {
		refuse('meta', 'a requester or a not-before date');
	}
	if (input.priority !== undefined && capabilities.priority !== true) refuse('priority', 'a priority');
	if ((input.attachments?.length ?? 0) > 0 && capabilities.taskAttachments !== true) {
		refuse('taskAttachments', 'attachments');
	}
}

/** The task was created but a later write of the same create failed. */
export class PartialCreateError extends PartialWriteError {
	/** The step that failed. */
	readonly step: CreateStepName;

	constructor(
		backendKind: BackendKind,
		/** The record as stored, with the steps before the failed one. */
		readonly task: VersionedRecord,
		steps: readonly CreateStep[],
		failed: number,
		cause: unknown
	) {
		super({
			backendKind,
			operation: 'create',
			taskId: task.id,
			applied: ['the task', ...steps.slice(0, failed).map(done => `its ${done.what}`)],
			notApplied: steps.slice(failed).map(todo => `its ${todo.what}`),
			hint: `Finish it with: ${steps
				.slice(failed)
				.map(todo => todo.repair(task.id))
				.join(' ; ')}`,
			cause,
		});
		this.name = 'PartialCreateError';
		this.step = steps[failed]!.step;
	}
}

/** A compound create over the port's own writes: `createBase` makes the task, the steps complete it. */
export async function createWithFields(
	backend: TaskBackend,
	input: CreateTaskInput,
	createBase: (base: CreateTaskInput) => Promise<VersionedRecord>
): Promise<WrittenRecord> {
	assertCreateSupported(backend.kind, backend.capabilities, input);
	let record = await createBase(plainCreateInput(input));
	const steps = createSteps(input);
	for (const [index, step] of steps.entries()) {
		try {
			record = (await step.run(backend, record.id)) as VersionedRecord;
		} catch (error) {
			throw new PartialCreateError(backend.kind, record, steps, index, error);
		}
	}
	return { ...record, eventsBy: 'caller' };
}

/** Title then description over the port's own writes; `expectedRevision` guards the first one. */
export async function textWrite(
	backend: TaskBackend,
	id: string,
	change: TextChange,
	options?: WriteOptions
): Promise<WrittenRecord> {
	const { title, description } = change;
	if (title === undefined && description === undefined) {
		throw new Error(`setText on ${id}: give a title and/or a description`);
	}
	if (title === undefined) return backend.setDescription(id, description!, options);
	const titled = await backend.setTitle(id, title, options);
	if (description === undefined) return titled;
	try {
		return await backend.setDescription(id, description);
	} catch (error) {
		throw new PartialWriteError({
			backendKind: backend.kind,
			operation: 'setText',
			taskId: id,
			applied: ['the title'],
			notApplied: ['the description'],
			hint: `Finish it with: task set-description ${id} <text>`,
			cause: error,
		});
	}
}

/** A set deletion stopped by a failure after at least one task was deleted. */
export class PartialDeleteSetError extends PartialWriteError {
	constructor(
		backendKind: BackendKind,
		readonly deletedIds: readonly string[],
		failedId: string,
		ids: readonly string[],
		cause: unknown
	) {
		super({
			backendKind,
			operation: 'deleteTasks',
			taskId: failedId,
			applied: deletedIds.map(id => `deleted ${id}`),
			notApplied: ids.slice(ids.indexOf(failedId)).map(id => `delete ${id}`),
			hint: 'Run the deletion again for the tasks still present.',
			cause,
		});
		this.name = 'PartialDeleteSetError';
	}
}

/** One deletion at a time, in order; with nothing deleted yet the original error propagates. */
export async function deleteSet(
	backendKind: BackendKind,
	ids: readonly string[],
	deleteOne: (id: string) => Promise<boolean>
): Promise<BackendDeleteResult> {
	const deleted: string[] = [];
	for (const id of ids) {
		try {
			if (await deleteOne(id)) deleted.push(id);
		} catch (error) {
			if (deleted.length === 0) throw error;
			throw new PartialDeleteSetError(backendKind, deleted, id, ids, error);
		}
	}
	return { deleted, eventsBy: 'caller' };
}

/** The answer of a write made by this process: it publishes the events. */
export async function byCaller<T extends object>(write: Promise<T>): Promise<T & { readonly eventsBy: 'caller' }> {
	return { ...(await write), eventsBy: 'caller' };
}
