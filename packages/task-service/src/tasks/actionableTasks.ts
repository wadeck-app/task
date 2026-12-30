import type { TaskServiceContext } from '../context/context.js';
import { InvalidListQueryError } from '../errors.js';
import { DEFAULT_ORDER, listTasks } from './listTasks.js';
import type { ListedTask } from './listTasks.js';
import { isBeforeNotBefore, notBeforeOf } from './notBefore.js';
import { openBlockerIds } from './openBlockers.js';
import type { Keyed } from './taskKey.js';

/** A task carrying this label is parked (it waits on someone): never actionable, whatever its status. */
export const WAITING_LABEL = 'waiting';

export interface ActionableInput {
	/** Who is asking: a task this worker holds stays actionable (in-progress work must finish). Absent: a held task is never offered. */
	worker?: string;
	/** Statuses a candidate may be in. Absent: every non-terminal status of the project. */
	statuses?: readonly string[];
	priorities?: readonly string[];
	/** Ordering plugin. Absent: `priority-then-oldest`, the order of `task next`. */
	order?: string;
	/** Keep the first N tasks AFTER every exclusion (1 to 1000). */
	limit?: number;
	fresh?: boolean;
	/** Every open (non-terminal) task, held, blocked or parked ones included, each carrying `claimedBy` and `blockedBy`. */
	open?: boolean;
	now?: Date;
}

/** A row of `task list --actionable`: the listed task plus who has claimed it and what blocks it. */
export type ActionableTask = Keyed<ListedTask> & {
	/** The worker holding the claim, while its lease is not over. Absent when nobody holds it. */
	claimedBy?: string;
	/** The open tasks that block it: always empty for an actionable task, filled in the `open` view. */
	blockedBy: string[];
	/** The date before which the task cannot be worked (UTC ISO text as stored), present only when one is set: shown by the open view. */
	notBefore?: string;
};

/**
 * What `task next` would offer, as a list: not terminal, no live claim (the asking worker's own claims stay), no assignee or the
 * asking worker, no open
 * `blockedBy` link, no `waiting` label. The candidates come from `listTasks` (the same `available` rule and ordering as `next`) and the
 * blockers from the same helper; the limit is cut after the exclusions so that "the 3 next tasks" are three real ones.
 */
export async function listActionable(ctx: TaskServiceContext, input: ActionableInput): Promise<ActionableTask[]> {
	const statuses =
		input.statuses ?? ctx.config.statuses.filter(status => !ctx.config.terminalStatuses.includes(status));
	// An empty status list would mean "no filter" to the list: with every status closed there is simply nothing to offer.
	if (statuses.length === 0) return [];
	const worker = input.worker?.trim();
	if (input.worker !== undefined && worker === '') {
		throw new InvalidListQueryError('as needs a name, found a blank one', 'Give the worker name, e.g. w1.');
	}
	const candidates = await listTasks(ctx, {
		statuses,
		...(input.open === true ? {} : { available: true }),
		...(worker === undefined || input.open === true ? {} : { worker, ownClaims: true }),
		order: input.order ?? DEFAULT_ORDER,
		...(input.priorities === undefined ? {} : { priorities: input.priorities }),
		...(input.fresh === true ? { fresh: true } : {}),
		...(input.now === undefined ? {} : { now: input.now }),
	});
	const offered: ActionableTask[] = [];
	for (const candidate of candidates as Array<Keyed<ListedTask>>) {
		if (input.limit !== undefined && offered.length >= input.limit) break;
		// One candidate at a time, in order: reads stay sequential and stop at the limit.
		const blockedBy = await openBlockerIds(ctx, candidate.id);
		if (input.open !== true && blockedBy.length > 0) continue;
		const resolved = await ctx.store.resolve(candidate.id);
		if (input.open !== true) {
			if ((resolved.labels ?? []).includes(WAITING_LABEL)) continue;
			// A task dated in the future is not actionable yet; the open view still lists it, with its date.
			if (isBeforeNotBefore(resolved.meta, input.now ?? new Date())) continue;
		}
		const { claimedBy, ...row } = candidate;
		const held = claimedBy !== undefined && candidate.leaseExpired !== true;
		const notBefore = notBeforeOf(resolved.meta);
		offered.push({
			...row,
			blockedBy,
			...(held ? { claimedBy } : {}),
			...(notBefore === undefined ? {} : { notBefore }),
		});
	}
	return offered;
}
