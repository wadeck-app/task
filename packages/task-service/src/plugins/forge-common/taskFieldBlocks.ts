// Assignee and lease for a forge: the decision of each operation over what the managed block of the issue holds. Pure: the forge
// reads the block, asks for the plan, and writes the block back in one change of the body. The rules are the ones of TaskStore
// (decideClaim, assertNoLiveLease, the typed errors), so a forge answers like the local store does.
import {
	TaskNotClaimedError,
	TaskReleaseRefusedError,
	assertNoLiveLease,
	checkAssigneeExpectation,
	decideClaim,
	normalizeAssignee,
	normalizeClaimRequest,
} from '@wadeck-app/task-core';
import type { ClaimOutcome, ClaimRequest } from '@wadeck-app/task-core';

import type { BlockHolding } from './managedBlock.js';

/** What `setAssignee` / `clearAssignee` decide: what the block must hold afterwards, and whether that is a change. */
export interface AssigneePlan {
	holding: BlockHolding;
	changed: boolean;
}

const lease = (current: BlockHolding) => ({ assignee: current.assignee, claimUntil: current.claim?.leaseUntil });

/** Sets the assignee without a lease. Refused over a live lease of another name unless `force` or `expected` was given (and checked). */
export function planSetAssignee(
	taskId: string,
	current: BlockHolding,
	assignee: string,
	now: string,
	options: { expected?: string | null; force?: boolean } = {}
): AssigneePlan {
	const normalized = normalizeAssignee(assignee);
	checkAssigneeExpectation(taskId, current.assignee, normalized, options.expected);
	const changed = current.assignee !== normalized || current.claim !== undefined;
	if (options.force !== true && options.expected === undefined) {
		assertNoLiveLease(taskId, lease(current), now, normalized);
	}
	return { holding: { assignee: normalized, claim: undefined }, changed };
}

/** Removes the assignee. An issue without one changes nothing; a live lease refuses (see planRelease). */
export function planClearAssignee(taskId: string, current: BlockHolding, now: string): AssigneePlan {
	assertNoLiveLease(taskId, lease(current), now);
	return { holding: { assignee: undefined, claim: undefined }, changed: current.assignee !== undefined };
}

export interface ClaimPlan {
	holding: BlockHolding;
	/** What the record must read after the write. */
	wrote: { assignee: string; claimUntil: string };
	outcome: ClaimOutcome;
	previousAssignee?: string;
	takeoverReason?: string;
}

/**
 * A leased set judged at `request.now` by the rules of the local store. Throws InvalidTaskFieldError for a bad request and
 * TaskClaimedError for a live lease held by someone else (or by the same name without `renew`).
 */
export function planClaim(
	taskId: string,
	current: BlockHolding,
	request: ClaimRequest & { expected?: string | null }
): ClaimPlan {
	const normalized = normalizeClaimRequest(request);
	const { expected } = request;
	checkAssigneeExpectation(taskId, current.assignee, normalized.claimedBy, expected);
	const decision = decideClaim(
		taskId,
		{ ...lease(current), ...(current.claim?.holder === undefined ? {} : { holder: current.claim.holder }) },
		expected === undefined ? normalized : { ...normalized, force: true }
	);
	// The holder of this hold replaces the previous one; a renewal that names none keeps the one the block has.
	const holder = normalized.holder ?? (decision.outcome === 'renewed' ? current.claim?.holder : undefined);
	return {
		holding: {
			assignee: normalized.claimedBy,
			claim: { leaseUntil: normalized.leaseUntil, ...(holder === undefined ? {} : { holder }) },
		},
		wrote: { assignee: normalized.claimedBy, claimUntil: normalized.leaseUntil },
		outcome: decision.outcome,
		...(decision.previousAssignee === undefined ? {} : { previousAssignee: decision.previousAssignee }),
		...(decision.takeoverReason === undefined ? {} : { takeoverReason: decision.takeoverReason }),
	};
}

/**
 * The conditional unset. Nobody assigned is a TaskNotClaimedError; with `claimedBy` (the expected assignee), another one needs
 * `force` (TaskReleaseRefusedError); without either, a live lease refuses.
 */
export function planRelease(
	taskId: string,
	current: BlockHolding,
	now: string,
	options: { claimedBy?: string; force?: boolean } = {}
): { previousAssignee: string; holding: BlockHolding } {
	const holder = current.assignee;
	if (holder === undefined) throw new TaskNotClaimedError(taskId);
	if (options.force !== true) {
		if (options.claimedBy !== undefined) {
			const requestedBy = normalizeAssignee(options.claimedBy);
			if (requestedBy !== holder) throw new TaskReleaseRefusedError(taskId, holder, requestedBy);
		} else assertNoLiveLease(taskId, lease(current), now);
	}
	return { previousAssignee: holder, holding: { assignee: undefined, claim: undefined } };
}

/** The content of the block with `holding` set; an absent part is removed (the other keys are kept as they are). */
export function withHolding(data: Record<string, unknown> | undefined, holding: BlockHolding): Record<string, unknown> {
	const next: Record<string, unknown> = { ...(data ?? {}) };
	if (holding.assignee === undefined) delete next['assignee'];
	else next['assignee'] = holding.assignee;
	if (holding.claim === undefined) delete next['claim'];
	else next['claim'] = holding.claim;
	return next;
}
