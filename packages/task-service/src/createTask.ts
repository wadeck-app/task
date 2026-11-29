import type { TaskRecord } from '@wadeck-app/task-core';

import { projectEnv, type TaskServiceContext } from './context.js';
import { InvalidTaskTextError } from './errors.js';
import type { TaskEvent } from './events.js';
import { IdempotencyJournal } from './idempotency/idempotencyJournal.js';
import { assertIdempotencyKey, createWithJournal } from './idempotency/idempotentCreate.js';
import { plain } from './plainRecord.js';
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
}

/** What makes a create safe to repeat. */
export interface CreateTaskOptions {
	/**
	 * A key the caller invents and repeats when it re-runs a create whose answer it lost (a UUID is fine; 8 to 128 characters of
	 * letters, digits and . _ : -). Same project + same key + same content = the same task, flagged `duplicate`, no event. See
	 * docs/claude/idempotent-create.md.
	 */
	idempotencyKey?: string;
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
function created(ctx: TaskServiceContext, task: TaskRecord): CreateTaskResult {
	return {
		task,
		events: [
			{
				name: 'onTaskCreated',
				payload: {
					taskId: task.id,
					status: task.status,
					// The full text, as before the split existed: subscribers reading it keep working.
					description: taskDescription(task),
					parentId: task.parentId,
					type: task.type,
					labels: task.labels ?? [],
					...projectEnv(ctx),
				},
			},
		],
	};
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
	const { title, description } = textsToStore(input);
	const parentId = input.parent === undefined ? undefined : (await ctx.store.resolve(input.parent)).id;
	const toStore = { title, status: ctx.config.defaultStatus, parentId, description };
	if (key === undefined) return created(ctx, plain(await ctx.store.create(toStore)));
	// The store of a context is a lazy proxy that answers every method name, so "has createKeyed" cannot be asked of it: the kind decides.
	// A remote project is the one whose WRITER (the serving machine) keeps the journal.
	if (ctx.store.kind === 'remote') {
		const keyed = await ctx.store.createKeyed!(toStore, key);
		const task = plain(keyed.task);
		return { ...(keyed.duplicate ? { task, events: [] } : created(ctx, task)), duplicate: keyed.duplicate };
	}
	const outcome = await createWithJournal(
		{
			journal: new IdempotencyJournal({ dataDir: ctx.storage.dataDir }),
			create: () => ctx.store.create(toStore),
			get: id => ctx.store.get(id),
		},
		key,
		toStore
	);
	const task = plain(outcome.task);
	return {
		...(outcome.duplicate ? { task, events: [] } : created(ctx, task)),
		duplicate: outcome.duplicate,
		...(outcome.recreated ? { recreated: true } : {}),
	};
}
