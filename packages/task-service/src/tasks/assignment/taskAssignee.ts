import { normalizeAssignee } from '@wadeck-app/task-core';

import { projectEnv, type TaskServiceContext } from '../../context/context.js';
import type { TaskEvent } from '../../events/events.js';
import { ownEvents } from '../shared/publisher.js';
import { plain } from '../shared/plainRecord.js';
import { taskKeyField } from '../shared/taskKey.js';
import { requireTaskField } from './taskFieldSupport.js';
import { releaseTask } from './taskClaim.js';
import type { TaskChangeResult } from '../write/taskFields.js';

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
 * Sets the person responsible for a task (free text, trimmed, at most 100 characters, one line). The claim is left as it is; the
 * same name changes nothing. `onTaskAssigneeChanged` (no `outcome`) only when the assignee differs.
 * A storage that does not carry assignees answers UnsupportedByBackendError.
 */
export async function setTaskAssignee(
	ctx: TaskServiceContext,
	/**
	 * `expected`: assign only when the stored assignee is this one (`null`: nobody), else AssigneeExpectationError; a matching one, like
	 * `force`, also overrides a live lease.
	 */
	input: { id: string; assignee: string; expected?: string | null; force?: boolean }
): Promise<TaskChangeResult> {
	await requireTaskField(ctx, 'assignee', 'setAssignee');
	const assignee = normalizeAssignee(input.assignee);
	const expected = typeof input.expected === 'string' ? normalizeAssignee(input.expected) : input.expected;
	const found = await ctx.store.resolve(input.id);
	const oldAssignee = found.assignee;
	const options = {
		...(expected === undefined ? {} : { expected }),
		...(input.force === true ? { force: true } : {}),
	};
	const written =
		Object.keys(options).length === 0
			? await ctx.store.setAssignee!(found.id, assignee)
			: await ctx.store.setAssignee!(found.id, assignee, options);
	const task = plain(written);
	// Dropping the lease of the same name is a change too.
	const changed = oldAssignee !== assignee || found.claimUntil !== undefined;
	return {
		task,
		events: ownEvents(written, changed ? [assigneeEvent(ctx, task, oldAssignee, assignee)] : []),
	};
}

/**
 * Removes the assignee of a task. `expected` (the assignee to unset) or `force` make it a conditional release, the only way over a
 * live lease. Without them, a task with no assignee is left as it is. `onTaskAssigneeChanged` (no `newAssignee`) only when something changed.
 */
export async function clearTaskAssignee(
	ctx: TaskServiceContext,
	input: { id: string; expected?: string; force?: boolean }
): Promise<TaskChangeResult> {
	await requireTaskField(ctx, 'assignee', 'clearAssignee');
	const found = await ctx.store.resolve(input.id);
	const oldAssignee = found.assignee;
	if (input.expected !== undefined || (input.force === true && oldAssignee !== undefined)) {
		return releaseTask(ctx, {
			id: found.id,
			...(input.expected === undefined ? {} : { claimedBy: input.expected }),
			...(input.force === true ? { force: true } : {}),
		});
	}
	const written = await ctx.store.clearAssignee!(found.id);
	const task = plain(written);
	return {
		task,
		events: ownEvents(written, oldAssignee === undefined ? [] : [assigneeEvent(ctx, task, oldAssignee, undefined)]),
	};
}
