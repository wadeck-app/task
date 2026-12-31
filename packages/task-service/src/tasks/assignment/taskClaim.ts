import { InvalidTaskFieldError, MAX_LEASE_MINUTES } from '@wadeck-app/task-core';
import type { ClaimHolder, ClaimOutcome, ClaimRequest, TaskRecord } from '@wadeck-app/task-core';

import { projectEnv, type TaskServiceContext } from '../../context/context.js';
import type { AssigneeChangeOutcome, TaskEvent } from '../../events/events.js';
import { ownEvents } from '../shared/publisher.js';
import { plain } from '../shared/plainRecord.js';
import { taskKeyField } from '../shared/taskKey.js';
import { TaskClosedError } from './taskClosedError.js';
import { requireTaskField } from './taskFieldSupport.js';

export interface ClaimTaskInput {
	/** Task id or unambiguous prefix. */
	id: string;
	/** The name that takes the task: free text, trimmed, at most 100 characters. It becomes the assignee. */
	claimedBy: string;
	/** Length of the lease, whole minutes 1 to 10080. Absent: `defaults.leaseMinutes` of the project config (30). */
	leaseMinutes?: number;
	/** The worker already holds the task: extend the lease instead of refusing. */
	renew?: boolean;
	/** Take the task even when someone else holds a live lease. */
	force?: boolean;
	/** Lease only when the stored assignee is this one (`null`: nobody); a match overrides its live lease. Not on distributed or remote. */
	expected?: string | null;
	/**
	 * Who is behind the claim (host, machine, the process that stands for the worker, session). Stored with the claim; a later worker
	 * on the same machine may take the task over, lease or not, when the process named here is gone. Absent: only the lease protects it.
	 */
	holder?: ClaimHolder;
	/** The instant the claim is judged at (the lease starts there). Absent: now. */
	now?: Date;
}

/**
 * A claimed task: the stored record plus its `revision`. This is the ONE answer that carries the revision (every other use case
 * strips it through `plain()`): the worker that claimed the task hands it back as the expected revision of its later writes, to
 * detect a concurrent change.
 */
export type ClaimedTask = TaskRecord & { revision: string };

export interface ClaimTaskResult {
	task: ClaimedTask;
	/** `claimed` a free task (or one whose lease was over for the same name), `renewed` the holder's own lease, `takeover` of another holder. */
	outcome: ClaimOutcome;
	/** The holder a takeover replaced. */
	previousAssignee?: string;
	/** ISO instant the lease ends. */
	claimUntil: string;
	/** Set when a live lease was taken because the process of its holder is gone: says which process. */
	takeoverReason?: string;
	/** Parts of the request that were not honoured (the claim itself was written): the caller shows them. */
	warnings?: string[];
	events: TaskEvent[];
}

function assigneeEvent(
	ctx: TaskServiceContext,
	payload: {
		taskId: string;
		taskKey?: string;
		oldAssignee?: string;
		newAssignee?: string;
		claimUntil?: string;
		outcome: AssigneeChangeOutcome;
	}
): TaskEvent {
	return { name: 'onTaskAssigneeChanged', payload: { ...payload, ...projectEnv(ctx) } };
}

function leaseMinutesOf(ctx: TaskServiceContext, requested: number | undefined): number {
	const minutes = requested ?? ctx.config.defaults.leaseMinutes;
	if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_LEASE_MINUTES) {
		throw new InvalidTaskFieldError(
			'lease',
			`a lease is a whole number of minutes, 1 to ${MAX_LEASE_MINUTES} (found ${String(minutes)})`,
			'Give the lease in minutes (for example 30), or leave it out for the default of the project (defaults.leaseMinutes).'
		);
	}
	return minutes;
}

/**
 * Assigns a task under a lease: check and write are one step in the backend (local: under the project write lock). Free (nobody, an
 * assignee without a lease, or an expired lease): taken. Live lease of another name: TaskClaimedError naming the holder and the time
 * left, unless `force` or a matching `expected`. Own live lease: refused unless `renew`. Fires `onTaskAssigneeChanged` with the
 * outcome and `claimUntil`. A storage that does not carry leases answers UnsupportedByBackendError.
 */
export async function claimTask(ctx: TaskServiceContext, input: ClaimTaskInput): Promise<ClaimTaskResult> {
	await requireTaskField(ctx, 'claim', 'claim');
	const minutes = leaseMinutesOf(ctx, input.leaseMinutes);
	const now = input.now ?? new Date();
	return claimUntil(ctx, {
		id: input.id,
		claimedBy: input.claimedBy,
		now: now.toISOString(),
		leaseUntil: new Date(now.getTime() + minutes * 60_000).toISOString(),
		...(input.holder === undefined ? {} : { holder: input.holder }),
		...(input.force === true ? { force: true } : {}),
		...(input.renew === true ? { renew: true } : {}),
		...(input.expected === undefined ? {} : { expected: input.expected }),
	});
}

/** {@link claimTask} with the instants already decided: what an actor runs for a delivered claim. */
export async function claimUntil(
	ctx: TaskServiceContext,
	input: ClaimRequest & { id: string; expected?: string | null }
): Promise<ClaimTaskResult> {
	await requireTaskField(ctx, 'claim', 'claim');
	const { id, ...request } = input;
	const found = await ctx.store.resolve(id);
	// The store does not know statuses: a closed task is refused here, whatever --force says (nothing written, no event).
	if (ctx.config.terminalStatuses.includes(found.status)) {
		throw new TaskClosedError(found.id, found.status);
	}
	const claimed = await ctx.store.claim!(found.id, request);
	const task: ClaimedTask = { ...plain(claimed.task), revision: claimed.task.revision };
	return {
		task,
		outcome: claimed.outcome,
		...(claimed.previousAssignee === undefined ? {} : { previousAssignee: claimed.previousAssignee }),
		claimUntil: task.claimUntil ?? input.leaseUntil,
		...(claimed.takeoverReason === undefined ? {} : { takeoverReason: claimed.takeoverReason }),
		...(claimed.warnings === undefined || claimed.warnings.length === 0 ? {} : { warnings: claimed.warnings }),
		events: ownEvents(claimed, [
			assigneeEvent(ctx, {
				taskId: task.id,
				...taskKeyField(ctx, task),
				...(found.assignee === undefined ? {} : { oldAssignee: found.assignee }),
				...(task.assignee === undefined ? {} : { newAssignee: task.assignee }),
				...(task.claimUntil === undefined ? {} : { claimUntil: task.claimUntil }),
				outcome: claimed.outcome,
			}),
		]),
	};
}

export interface ReleaseTaskResult {
	task: TaskRecord;
	/** The assignee that was unset. */
	previousAssignee: string;
	events: TaskEvent[];
}

/**
 * The conditional unset: the assignee and its lease are cleared. TaskNotClaimedError when nobody is assigned; with `claimedBy` (the
 * expected assignee), another one needs `force` (TaskReleaseRefusedError). Fires `onTaskAssigneeChanged` with outcome `released`.
 */
export async function releaseTask(
	ctx: TaskServiceContext,
	input: { id: string; claimedBy?: string; force?: boolean }
): Promise<ReleaseTaskResult> {
	await requireTaskField(ctx, 'claim', 'release');
	const found = await ctx.store.resolve(input.id);
	const released = await ctx.store.release!(found.id, {
		...(input.claimedBy === undefined ? {} : { claimedBy: input.claimedBy }),
		...(input.force === true ? { force: true } : {}),
	});
	const task = plain(released.task);
	return {
		task,
		previousAssignee: released.previousAssignee,
		events: ownEvents(released, [
			assigneeEvent(ctx, {
				taskId: task.id,
				...taskKeyField(ctx, task),
				oldAssignee: released.previousAssignee,
				...(task.assignee === undefined ? {} : { newAssignee: task.assignee }),
				outcome: 'released',
			}),
		]),
	};
}
