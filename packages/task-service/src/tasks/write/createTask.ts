import { NOT_BEFORE_META_KEY, PartialCreateError, REQUESTER_MAX, REQUESTER_META_KEY } from '@wadeck-app/task-core';
import type { CommentAttachment, EventPublisher, TaskRecord, WrittenRecord } from '@wadeck-app/task-core';

import { projectEnv, type TaskServiceContext } from '../../context/context.js';
import { InvalidStatusError, InvalidTaskTextError } from '../../errors.js';
import type { TaskEvent } from '../../events/events.js';
import { IdempotencyJournal } from '../../idempotency/idempotencyJournal.js';
import { IdempotencyKeyReuseError } from '../../idempotency/idempotencyErrors.js';
import { assertIdempotencyKey, createWithJournal } from '../../idempotency/idempotentCreate.js';
import { normalizeNotBefore } from '../shared/notBefore.js';
import { plain } from '../shared/plainRecord.js';
import { ownEvents } from '../shared/publisher.js';
import { checkTaskAttachments } from './taskAttachments.js';
import { checkPriorityForCreate, priorityEvent } from '../assignment/taskPriority.js';
import { taskKeyField } from '../shared/taskKey.js';
import { splitHeadline, taskDescription } from '../shared/taskText.js';

export interface CreateTaskInput {
	/** The headline. Alone it is the single text of the task (split when long, see {@link splitHeadline}). */
	title?: string;
	/**
	 * The body. With a `title` it is stored as given (it wins over any split); alone it is the single text, like `title`
	 * alone (the input of callers that only know a description: the module's `POST /tasks {description}`, flows).
	 */
	description?: string;
	/** Parent task id or unambiguous prefix. */
	parent?: string;
	/**
	 * Who asked for the task (free text, 1..{@link REQUESTER_MAX} characters, no control character; never defaulted to the OS user).
	 * Stored as the metadata key {@link REQUESTER_META_KEY} (every storage holds metadata) and carried by `onTaskCreated`.
	 */
	requester?: string;
	/** One of the project's priorities. */
	priority?: string;
	/** Instant with its time zone before which the task is not offered. */
	notBefore?: string;
	/** Files kept with the task (only a storage with `taskAttachments`); read by the adapter. */
	attachments?: readonly CommentAttachment[];
}

export { REQUESTER_MAX, REQUESTER_META_KEY };

/** The task was created but a later part of the same create was not stored: says which, how to finish, and what to publish. */
export class CreatedTaskIncompleteError extends Error {
	readonly hint: string;
	readonly taskId: string;

	constructor(
		readonly step: 'priority' | 'notBefore' | 'attachments',
		partial: Pick<PartialCreateError, 'taskId' | 'cause'>,
		/** The requested value, for the command that sets it. */
		value: string,
		/** The events of what WAS stored: the caller delivers them. */
		readonly events: TaskEvent[]
	) {
		const id = partial.taskId;
		const reason = partial.cause instanceof Error ? partial.cause.message : String(partial.cause);
		const what = { priority: 'priority', notBefore: 'not-before date', attachments: 'attachments' }[step];
		super(`task ${id} was created but its ${what} could not be stored: ${reason}`, { cause: partial });
		this.name = 'CreatedTaskIncompleteError';
		this.taskId = id;
		this.hint = {
			priority: `Set it with: task set-priority ${id} ${value}`,
			notBefore: `Set it with: task set-not-before ${id} ${value}`,
			attachments: `Attach them with: task attach ${id} <file>...`,
		}[step];
	}
}

/** The trimmed requester, or a refusal that names the fix; nothing is created for a refused one. */
export function normalizeRequester(raw: string): string {
	const text = raw.trim();
	const hint = `Give a short name of who asks (1 to ${REQUESTER_MAX} characters, no control character): task new "<title>" --requester <name>`;
	if (text === '') throw new InvalidTaskTextError('the requester is empty', hint);
	if (text.length > REQUESTER_MAX) {
		throw new InvalidTaskTextError(
			`the requester has ${text.length} characters, the maximum is ${REQUESTER_MAX}`,
			hint
		);
	}
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code < 0x20 || code === 0x7f) {
			throw new InvalidTaskTextError(
				`the requester holds a control character (code ${code}) at position ${i + 1}`,
				hint
			);
		}
	}
	return text;
}

/** What makes a create safe to repeat. */
export interface CreateTaskOptions {
	/**
	 * A key the caller invents and repeats when it re-runs a create whose answer it lost (a UUID is fine; 8 to 128 characters of
	 * letters, digits and . _ : -). Same project + same key + same content = the same task, flagged `duplicate`, no event. See
	 * docs/claude/idempotent-create.md.
	 */
	idempotencyKey?: string;
	/** The status to create in, one of the project's (a replicated create carries it). Default: the project's default. */
	status?: string;
	/** The id of the stamped operation this create belongs to (actor): see createWithJournal. */
	operationId?: string;
	/** The ISO instant of that operation: the clock of the journal, never the one of the node applying it. */
	operationAt?: string;
}

export interface CreateTaskResult {
	task: TaskRecord;
	events: TaskEvent[];
	/** Only with a key: true when the task is the one an earlier attempt with this key created (no event is raised for it). */
	duplicate?: boolean;
	/** Only with a key: the task of the earlier attempt no longer existed, so it was made again (the caller says so). */
	recreated?: boolean;
}

function isBlank(text: string | undefined): boolean {
	return text === undefined || text.trim() === '';
}

/** The title and description to store for the input: an explicit pair as given, a single text split when long. */
function textsToStore(input: CreateTaskInput): { title: string; description?: string } {
	if (isBlank(input.title) && isBlank(input.description)) {
		throw new InvalidTaskTextError(
			'a task needs a title or a description',
			'Give the text of the task: task new "<title>" [--description <text>]'
		);
	}
	if (isBlank(input.title) !== isBlank(input.description)) {
		return splitHeadline((isBlank(input.title) ? input.description : input.title)!);
	}
	return { title: input.title!, description: input.description! };
}

/** The `onTaskCreated` event of a task. */
function createdEvent(ctx: TaskServiceContext, task: TaskRecord, requester?: string): TaskEvent {
	return {
		name: 'onTaskCreated',
		payload: {
			taskId: task.id,
			...taskKeyField(ctx, task),
			status: task.status,
			// The full text, as before the split existed: subscribers reading it keep working.
			description: taskDescription(task),
			parentId: task.parentId,
			type: task.type,
			labels: task.labels ?? [],
			// Absent when nobody said (never the OS user).
			...(requester === undefined ? {} : { requester }),
			...projectEnv(ctx),
		},
	};
}

/** What a create was asked to store besides the task, already normalized. */
interface Extras {
	requester?: string;
	priority?: string;
	notBefore?: string;
}

/** The events of the extras a create stored (the requester travels in `onTaskCreated`). */
function extraEvents(ctx: TaskServiceContext, task: TaskRecord, { priority, notBefore }: Extras): TaskEvent[] {
	return [
		...(priority === undefined ? [] : [priorityEvent(ctx, task, undefined, priority)]),
		...(notBefore === undefined ? [] : [notBeforeEvent(ctx, task, undefined, notBefore)]),
	];
}

function notBeforeEvent(
	ctx: TaskServiceContext,
	task: TaskRecord,
	oldValue: string | undefined,
	newValue: string
): TaskEvent {
	return {
		name: 'onTaskMetaChanged',
		payload: {
			taskId: task.id,
			...taskKeyField(ctx, task),
			key: NOT_BEFORE_META_KEY,
			oldValue,
			newValue,
			...projectEnv(ctx),
		},
	};
}

/** What the use case says when a part of a compound create failed (see PartialCreateError). */
function incomplete(ctx: TaskServiceContext, error: PartialCreateError, extras: Extras): Error {
	const task = plain(error.task);
	const { requester, priority, notBefore } = extras;
	if (error.step === 'requester') {
		const reason = error.cause instanceof Error ? error.cause.message : String(error.cause);
		return new InvalidTaskTextError(
			`task ${task.id} was created but its requester could not be stored: ${reason}`,
			`Set it with: task set-meta ${task.id} ${REQUESTER_META_KEY} "${requester}" (or repeat the create with the same --idempotency-key)`
		);
	}
	const stored: Extras = {
		...(error.step === 'priority' ? {} : { priority }),
		...(error.step === 'attachments' ? { notBefore } : {}),
	};
	return new CreatedTaskIncompleteError(error.step, error, (error.step === 'priority' ? priority : notBefore) ?? '', [
		createdEvent(ctx, task, requester),
		...extraEvents(ctx, task, stored),
	]);
}

/**
 * The repair of a repeated keyed create whose first attempt stopped halfway: the task exists, only what it lacks or holds
 * otherwise is written (files: compared by content, see `skipHeld`). A requester completed now means the first event was never raised.
 */
async function completeDuplicate(
	ctx: TaskServiceContext,
	found: TaskRecord,
	{ requester, priority, notBefore }: Extras,
	attachments: readonly CommentAttachment[]
): Promise<{ task: TaskRecord; events: TaskEvent[] }> {
	let task = found;
	const events: TaskEvent[] = [];
	const write = async (operation: () => Promise<WrittenRecord>, event: () => TaskEvent[]): Promise<void> => {
		const written = await operation();
		task = plain(written);
		events.push(...ownEvents(written, event()));
	};
	if (requester !== undefined) {
		const held = Object.hasOwn(task.meta ?? {}, REQUESTER_META_KEY) ? task.meta![REQUESTER_META_KEY] : undefined;
		if (held !== undefined && held !== requester) throw new IdempotencyKeyReuseError(task.id, task.createdAt);
		if (held === undefined) {
			await write(
				() => ctx.store.setMeta(task.id, REQUESTER_META_KEY, requester),
				() => [createdEvent(ctx, task, requester)]
			);
		}
	}
	if (priority !== undefined && task.priority !== priority) {
		const old = task.priority;
		await write(
			() => ctx.store.setPriority!(task.id, priority),
			() => [priorityEvent(ctx, task, old, priority)]
		);
	}
	if (notBefore !== undefined && task.meta?.[NOT_BEFORE_META_KEY] !== notBefore) {
		const old = task.meta?.[NOT_BEFORE_META_KEY];
		await write(
			() => ctx.store.setMeta(task.id, NOT_BEFORE_META_KEY, notBefore),
			() => [notBeforeEvent(ctx, task, old, notBefore)]
		);
	}
	if (attachments.length > 0) {
		try {
			await write(
				() => ctx.store.addAttachments!(task.id, attachments, { skipHeld: true }),
				() => []
			);
		} catch (cause) {
			throw new CreatedTaskIncompleteError('attachments', { taskId: task.id, cause }, '', events);
		}
	}
	return { task, events };
}

/**
 * Creates a task in the configured default status, optionally under a parent, with everything asked in ONE storage operation.
 * The description is stored only when it differs from the title. A single long text becomes a headline (title) plus the
 * full text (description); an explicit title and description are never reshaped.
 *
 * With `options.idempotencyKey` the create can be repeated: the same key with the same content answers the task of the first
 * attempt (`duplicate: true`, no `onTaskCreated`). The journal of this project sits in front of the create of every storage.
 */
export async function createTask(
	ctx: TaskServiceContext,
	input: CreateTaskInput,
	options: CreateTaskOptions = {}
): Promise<CreateTaskResult> {
	const key = options.idempotencyKey;
	const status = options.status ?? ctx.config.defaultStatus;
	if (!ctx.config.statuses.includes(status)) {
		throw new InvalidStatusError(status, ctx.config.statuses, []);
	}
	if (key !== undefined) assertIdempotencyKey(key);
	const requester = input.requester === undefined ? undefined : normalizeRequester(input.requester);
	const notBefore = input.notBefore === undefined ? undefined : normalizeNotBefore(input.notBefore);
	const priority = input.priority === undefined ? undefined : await checkPriorityForCreate(ctx, input.priority);
	const attachments = input.attachments ?? [];
	if (attachments.length > 0) checkTaskAttachments(ctx, attachments);
	const extras: Extras = { requester, priority, notBefore };
	const { title, description } = textsToStore(input);
	const parentId = input.parent === undefined ? undefined : (await ctx.store.resolve(input.parent)).id;
	const toStore = { title, status, parentId, description };

	let publisher: EventPublisher = 'caller';
	const create = async (): Promise<WrittenRecord> => {
		const written = await ctx.store.create({
			...toStore,
			...(requester === undefined ? {} : { requester }),
			...(priority === undefined ? {} : { priority }),
			...(notBefore === undefined ? {} : { notBefore }),
			...(attachments.length === 0 ? {} : { attachments }),
			...(key !== undefined && ctx.submitsWrites === true ? { idempotencyKey: key } : {}),
		});
		publisher = written.eventsBy;
		return written;
	};
	const events = (task: TaskRecord): TaskEvent[] =>
		ownEvents({ eventsBy: publisher }, [createdEvent(ctx, task, requester), ...extraEvents(ctx, task, extras)]);

	try {
		if (key === undefined) {
			const task = plain(await create());
			return { task, events: events(task) };
		}
		// A distributed create is deduped by the journal of each node that applies it, not here.
		if (ctx.submitsWrites === true) {
			const written = await create();
			const task = plain(written);
			return { task, events: events(task), duplicate: written.duplicate === true };
		}
		const outcome = await createWithJournal(
			{
				// A stamped create dates its entry by the message: every node expires it at the same instant.
				journal: new IdempotencyJournal({
					dataDir: ctx.storage.dataDir,
					...(options.operationAt === undefined ? {} : { now: () => Date.parse(options.operationAt!) }),
				}),
				create,
				get: id => ctx.store.get(id),
				...(options.operationId === undefined ? {} : { operationId: options.operationId }),
			},
			key,
			{ ...toStore, attachments },
			requester
		);
		const flags = { duplicate: outcome.duplicate, ...(outcome.recreated ? { recreated: true } : {}) };
		if (!outcome.duplicate) {
			const task = plain(outcome.task);
			return { task, events: events(task), ...flags };
		}
		return { ...(await completeDuplicate(ctx, plain(outcome.task), extras, attachments)), ...flags };
	} catch (error) {
		if (error instanceof PartialCreateError) throw incomplete(ctx, error, extras);
		throw error;
	}
}
