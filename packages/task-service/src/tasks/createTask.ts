import type { TaskRecord } from '@wadeck-app/task-core';

import { projectEnv, type TaskServiceContext } from '../context/context.js';
import { InvalidTaskTextError } from '../errors.js';
import type { TaskEvent } from '../events/events.js';
import { IdempotencyJournal } from '../idempotency/idempotencyJournal.js';
import { IdempotencyKeyReuseError } from '../idempotency/idempotencyErrors.js';
import { assertIdempotencyKey, createWithJournal } from '../idempotency/idempotentCreate.js';
import { plain } from './plainRecord.js';
import { taskKeyField } from './taskKey.js';
import { splitHeadline, taskDescription } from './taskText.js';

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
}

/** The metadata key that holds the requester of a task. */
export const REQUESTER_META_KEY = 'requester';
/** The longest requester, in characters. */
export const REQUESTER_MAX = 80;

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
	/** Local storage only: the id of the task (8 lowercase base-36 characters), for a replicated command that must create the same task on every node. */
	id?: string;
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

/** The answer of a create that happened: the task and its `onTaskCreated` event. */
function created(ctx: TaskServiceContext, task: TaskRecord, requester?: string): CreateTaskResult {
	return {
		task,
		events: [
			{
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
			},
		],
	};
}

/**
 * Makes sure the task carries the requester (`completed`: it was written now): written when the task has none, left alone when it already holds the same one, refused
 * when it holds another (a repeated keyed create of a remote project with a different requester is not the same create).
 */
async function withRequester(
	ctx: TaskServiceContext,
	task: TaskRecord,
	requester: string | undefined
): Promise<{ task: TaskRecord; completed: boolean }> {
	if (requester === undefined) return { task, completed: false };
	const held = Object.hasOwn(task.meta ?? {}, REQUESTER_META_KEY) ? task.meta![REQUESTER_META_KEY] : undefined;
	if (held === requester) return { task, completed: false };
	if (held !== undefined) throw new IdempotencyKeyReuseError(task.id, task.createdAt);
	try {
		return { task: plain(await ctx.store.setMeta(task.id, REQUESTER_META_KEY, requester)), completed: true };
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		throw new InvalidTaskTextError(
			`task ${task.id} was created but its requester could not be stored: ${reason}`,
			`Set it with: task set-meta ${task.id} ${REQUESTER_META_KEY} "${requester}" (or repeat the create with the same --idempotency-key)`
		);
	}
}

/**
 * Creates a task in the configured default status, optionally under a parent.
 * The description is stored only when it differs from the title. A single long text becomes a headline (title) plus the
 * full text (description); an explicit title and description are never reshaped.
 *
 * With `options.idempotencyKey` the create can be repeated: the same key with the same content answers the task of the first
 * attempt (`duplicate: true`, no event). A storage whose writer keeps the journal itself (a remote project) takes the key; any other
 * gets the journal of this project in front of its create.
 */
export async function createTask(
	ctx: TaskServiceContext,
	input: CreateTaskInput,
	options: CreateTaskOptions = {}
): Promise<CreateTaskResult> {
	const key = options.idempotencyKey;
	if (key !== undefined) assertIdempotencyKey(key);
	const requester = input.requester === undefined ? undefined : normalizeRequester(input.requester);
	const { title, description } = textsToStore(input);
	const parentId = input.parent === undefined ? undefined : (await ctx.store.resolve(input.parent)).id;
	const toStore = {
		title,
		status: ctx.config.defaultStatus,
		parentId,
		description,
		...(options.id === undefined ? {} : { id: options.id }),
	};
	// The requester is a second write (metadata) right after the create, BEFORE the event: a failure names the task and the fix. A repeat
	// with the same idempotency key finds the task and completes the requester (see withRequester).
	if (key === undefined) {
		const { task } = await withRequester(ctx, plain(await ctx.store.create(toStore)), requester);
		return created(ctx, task, requester);
	}
	// The store of a context is a lazy proxy that answers every method name, so "has createKeyed" cannot be asked of it: the kind decides.
	// A remote project is the one whose WRITER (the serving machine) keeps the journal.
	if (ctx.store.kind === 'remote') {
		const keyed = await ctx.store.createKeyed!(toStore, key);
		const { task, completed } = await withRequester(ctx, plain(keyed.task), requester);
		// A duplicate whose requester had to be written now is the repair of a half-done create: its event was never raised.
		return {
			...(keyed.duplicate && !completed ? { task, events: [] } : created(ctx, task, requester)),
			duplicate: keyed.duplicate,
		};
	}
	const outcome = await createWithJournal(
		{
			journal: new IdempotencyJournal({ dataDir: ctx.storage.dataDir }),
			create: () => ctx.store.create(toStore),
			get: id => ctx.store.get(id),
		},
		key,
		toStore,
		requester
	);
	const { task, completed } = await withRequester(ctx, plain(outcome.task), requester);
	return {
		// A duplicate whose requester had to be written now is the repair of a half-done create: its event was never raised.
		...(outcome.duplicate && !completed ? { task, events: [] } : created(ctx, task, requester)),
		duplicate: outcome.duplicate,
		...(outcome.recreated ? { recreated: true } : {}),
	};
}
