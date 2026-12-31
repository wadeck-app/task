import { resolveTypeValidationStrategy } from '@wadeck-app/task-core';
import type { TaskRecord } from '@wadeck-app/task-core';

import { projectEnv, type TaskServiceContext } from '../../context/context.js';
import { InvalidTaskTypeError } from '../../errors.js';
import type { TaskEvent } from '../../events/events.js';
import { NOT_BEFORE_META_KEY, normalizeNotBefore } from '../shared/notBefore.js';
import { refuseBlank } from '../shared/notBlank.js';
import { ownEvents } from '../shared/publisher.js';
import { plain } from '../shared/plainRecord.js';
import { taskKeyField } from '../shared/taskKey.js';

/** The updated task and the events the change produced (none when nothing really changed). */
export interface TaskChangeResult {
	task: TaskRecord;
	events: TaskEvent[];
}

/**
 * Sets a task's type; validated against the project's configured `types` (any string when none are configured).
 * `onTaskTypeChanged` only when the type differs from the current one (the store rewrites the file either way).
 */
export async function setType(ctx: TaskServiceContext, input: { id: string; type: string }): Promise<TaskChangeResult> {
	refuseBlank('type', input.type);
	const validation = resolveTypeValidationStrategy(ctx.config.types).validate(input.type);
	if (!validation.valid) {
		throw new InvalidTaskTypeError(input.type, validation.error);
	}
	const before = await ctx.store.resolve(input.id);
	const oldType = before.type;
	const written = await ctx.store.setType(before.id, input.type);
	const task = plain(written);
	const events: TaskEvent[] =
		oldType === input.type
			? []
			: [
					{
						name: 'onTaskTypeChanged',
						payload: {
							taskId: task.id,
							...taskKeyField(ctx, task),
							oldType,
							newType: input.type,
							...projectEnv(ctx),
						},
					},
				];
	return { task, events: ownEvents(written, events) };
}

/** Adds a label to a task. `onTaskLabelAdded` only when the task did not have it (the store ignores a duplicate). */
export async function addLabel(
	ctx: TaskServiceContext,
	input: { id: string; label: string }
): Promise<TaskChangeResult> {
	refuseBlank('label', input.label);
	const before = await ctx.store.resolve(input.id);
	const had = (before.labels ?? []).includes(input.label);
	const written = await ctx.store.addLabel(before.id, input.label);
	const task = plain(written);
	const events: TaskEvent[] = had
		? []
		: [
				{
					name: 'onTaskLabelAdded',
					payload: { taskId: task.id, ...taskKeyField(ctx, task), label: input.label, ...projectEnv(ctx) },
				},
			];
	return { task, events: ownEvents(written, events) };
}

/** Removes a label from a task. `onTaskLabelRemoved` only when the task had it (removing an absent label changes nothing). */
export async function removeLabel(
	ctx: TaskServiceContext,
	input: { id: string; label: string }
): Promise<TaskChangeResult> {
	const before = await ctx.store.resolve(input.id);
	const had = (before.labels ?? []).includes(input.label);
	const written = await ctx.store.removeLabel(before.id, input.label);
	const task = plain(written);
	const events: TaskEvent[] = had
		? [
				{
					name: 'onTaskLabelRemoved',
					payload: { taskId: task.id, ...taskKeyField(ctx, task), label: input.label, ...projectEnv(ctx) },
				},
			]
		: [];
	return { task, events: ownEvents(written, events) };
}

/**
 * Sets a metadata key/value on a task (an empty value is valid). `onTaskMetaChanged` only when the key is new or its
 * value differs; `oldValue` is undefined for a new key (an existing empty value is "").
 */
export async function setMeta(
	ctx: TaskServiceContext,
	input: { id: string; key: string; value: string }
): Promise<TaskChangeResult> {
	refuseBlank('metadata key', input.key);
	// The not-before date is refused before anything is read or written when it is not an instant with a zone.
	const value = input.key === NOT_BEFORE_META_KEY ? normalizeNotBefore(input.value) : input.value;
	const before = await ctx.store.resolve(input.id);
	// Own property only: a key such as "constructor" must not read as already set.
	const oldValue = Object.hasOwn(before.meta ?? {}, input.key) ? before.meta![input.key] : undefined;
	const written = await ctx.store.setMeta(before.id, input.key, value);
	const task = plain(written);
	const events: TaskEvent[] =
		oldValue === value
			? []
			: [
					{
						name: 'onTaskMetaChanged',
						payload: {
							taskId: task.id,
							...taskKeyField(ctx, task),
							key: input.key,
							oldValue,
							newValue: value,
							...projectEnv(ctx),
						},
					},
				];
	return { task, events: ownEvents(written, events) };
}

/** Removes a metadata key. `onTaskMetaChanged` (`newValue` absent) only when the key existed. */
export async function unsetMeta(
	ctx: TaskServiceContext,
	input: { id: string; key: string }
): Promise<TaskChangeResult> {
	const before = await ctx.store.resolve(input.id);
	if (!Object.hasOwn(before.meta ?? {}, input.key)) {
		// Nothing changes: the answer is the whole record (`resolve` has no history, comments or links).
		return { task: plain(await ctx.store.get(before.id)), events: [] };
	}
	const oldValue = before.meta![input.key];
	const written = await ctx.store.removeMeta(before.id, input.key);
	const task = plain(written);
	return {
		task,
		events: ownEvents(written, [
			{
				name: 'onTaskMetaChanged',
				payload: {
					taskId: task.id,
					...taskKeyField(ctx, task),
					key: input.key,
					oldValue,
					newValue: undefined,
					...projectEnv(ctx),
				},
			},
		]),
	};
}

/** Clears the type of a task. `onTaskTypeChanged` (`newType` absent) only when the task had one. */
export async function unsetType(ctx: TaskServiceContext, input: { id: string }): Promise<TaskChangeResult> {
	const before = await ctx.store.resolve(input.id);
	if (before.type === undefined) {
		// Nothing changes: the answer is the whole record (`resolve` has no history, comments or links).
		return { task: plain(await ctx.store.get(before.id)), events: [] };
	}
	const written = await ctx.store.clearType(before.id);
	const task = plain(written);
	return {
		task,
		events: ownEvents(written, [
			{
				name: 'onTaskTypeChanged',
				payload: {
					taskId: task.id,
					...taskKeyField(ctx, task),
					oldType: before.type,
					newType: undefined,
					...projectEnv(ctx),
				},
			},
		]),
	};
}
