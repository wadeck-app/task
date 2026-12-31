import { normalizePriority } from '@wadeck-app/task-core';

import { projectEnv, type TaskServiceContext } from '../../context/context.js';
import type { TaskEvent } from '../../events/events.js';
import { ownEvents } from '../shared/publisher.js';
import { plain } from '../shared/plainRecord.js';
import { taskKeyField } from '../shared/taskKey.js';
import { requireTaskField } from './taskFieldSupport.js';
import type { TaskChangeResult } from '../write/taskFields.js';

export function priorityEvent(
	ctx: TaskServiceContext,
	task: { id: string; number?: number },
	oldPriority: string | undefined,
	newPriority: string | undefined
): TaskEvent {
	return {
		name: 'onTaskPriorityChanged',
		payload: { taskId: task.id, ...taskKeyField(ctx, task), oldPriority, newPriority, ...projectEnv(ctx) },
	};
}

/**
 * Sets the priority of a task; it must be one of the project's `priorities` (config order, highest first), compared after trimming.
 * `onTaskPriorityChanged` only when it differs from the one the task had (`oldPriority` absent when it had none: the project default
 * applied). A storage that does not carry priorities answers UnsupportedByBackendError.
 */
export async function setTaskPriority(
	ctx: TaskServiceContext,
	input: { id: string; priority: string }
): Promise<TaskChangeResult> {
	await requireTaskField(ctx, 'priority', 'setPriority');
	const priority = normalizePriority(input.priority, ctx.config.priorities);
	const found = await ctx.store.resolve(input.id);
	const oldPriority = found.priority;
	const written = await ctx.store.setPriority!(found.id, priority);
	const task = plain(written);
	return {
		task,
		events: ownEvents(written, oldPriority === priority ? [] : [priorityEvent(ctx, task, oldPriority, priority)]),
	};
}

/** Removes the priority of a task (the project default applies again). `onTaskPriorityChanged` (no `newPriority`) only when it had one. */
export async function clearTaskPriority(ctx: TaskServiceContext, input: { id: string }): Promise<TaskChangeResult> {
	await requireTaskField(ctx, 'priority', 'clearPriority');
	const found = await ctx.store.resolve(input.id);
	const oldPriority = found.priority;
	const written = await ctx.store.clearPriority!(found.id);
	const task = plain(written);
	return {
		task,
		events: ownEvents(written, oldPriority === undefined ? [] : [priorityEvent(ctx, task, oldPriority, undefined)]),
	};
}

/**
 * Checks a priority BEFORE a task is created with it (`task new --priority`): a storage without priorities or a value outside the
 * project's `priorities` is refused with the same errors as `setTaskPriority`, so nothing is created. Returns the value to store.
 */
export async function checkPriorityForCreate(ctx: TaskServiceContext, priority: string): Promise<string> {
	await requireTaskField(ctx, 'priority', 'setPriority');
	return normalizePriority(priority, ctx.config.priorities);
}
