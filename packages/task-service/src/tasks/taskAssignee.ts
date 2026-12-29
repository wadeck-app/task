import { normalizeAssignee } from '@wadeck-app/task-core';

import { projectEnv, type TaskServiceContext } from '../context/context.js';
import type { TaskEvent } from '../events/events.js';
import { ownEvents } from './publisher.js';
import { plain } from './plainRecord.js';
import { taskKeyField } from './taskKey.js';
import { requireTaskField } from './taskFieldSupport.js';
import type { TaskChangeResult } from './taskFields.js';

function assigneeEvent(
	ctx: TaskServiceContext,
	task: { id: string; number?: number },
	oldAssignee: string | undefined,
	newAssignee: string | undefined
): TaskEvent {
	return {
		name: 'onTaskAssigneeChanged',
		payload: { taskId: task.id, ...taskKeyField(ctx, task), oldAssignee, newAssignee, ...projectEnv(ctx) },
	};
}

/**
 * Gives a task to a name by hand (free text, trimmed, at most 100 characters, one line). Changing the assignee drops the lease of a
 * previous claim; the same name changes nothing. `onTaskAssigneeChanged` (no `outcome`) only when the assignee differs.
 * A storage that does not carry assignees answers UnsupportedByBackendError.
 */
export async function setTaskAssignee(
	ctx: TaskServiceContext,
	/** `expected`: assign only when the stored assignee is this one (`null`: nobody), else AssigneeExpectationError. */
	input: { id: string; assignee: string; expected?: string | null }
): Promise<TaskChangeResult> {
	await requireTaskField(ctx, 'assignee', 'setAssignee');
	const assignee = normalizeAssignee(input.assignee);
	const expected = typeof input.expected === 'string' ? normalizeAssignee(input.expected) : input.expected;
	const found = await ctx.store.resolve(input.id);
	const oldAssignee = found.assignee;
	const written =
		expected === undefined
			? await ctx.store.setAssignee!(found.id, assignee)
			: await ctx.store.setAssignee!(found.id, assignee, { expected });
	const task = plain(written);
	return {
		task,
		events: ownEvents(written, oldAssignee === assignee ? [] : [assigneeEvent(ctx, task, oldAssignee, assignee)]),
	};
}

/** Removes the assignee and the lease of a task. `onTaskAssigneeChanged` (no `newAssignee`, no `outcome`) only when it had an assignee. */
export async function clearTaskAssignee(ctx: TaskServiceContext, input: { id: string }): Promise<TaskChangeResult> {
	await requireTaskField(ctx, 'assignee', 'clearAssignee');
	const found = await ctx.store.resolve(input.id);
	const oldAssignee = found.assignee;
	const written = await ctx.store.clearAssignee!(found.id);
	const task = plain(written);
	return {
		task,
		events: ownEvents(written, oldAssignee === undefined ? [] : [assigneeEvent(ctx, task, oldAssignee, undefined)]),
	};
}
