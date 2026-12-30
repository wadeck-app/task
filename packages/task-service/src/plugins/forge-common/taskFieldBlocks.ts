// Assignee and claim for a forge: the decision of each operation over what the managed block of the issue holds. Pure: the forge
// reads the block, asks for the plan, and writes the block back in one change of the body. The rules are the ones of TaskStore
// (decideClaim, normalizeAssignee, the typed errors), so a forge answers like the local store does. The assignee (the person
// responsible) and the claim (the worker under a lease) are two keys: an operation on one never changes the other.
import {
	TaskNotClaimedError,
	TaskReleaseRefusedError,
	decideClaim,
	normalizeAssignee,
	normalizeClaimRequest,
} from '@wadeck-app/task-core';
import type { ClaimOutcome, ClaimRequest } from '@wadeck-app/task-core';

import type { BlockClaim, BlockHolding } from './managedBlock.js';

/** What `setAssignee` / `clearAssignee` decide: what the block must hold afterwards, and whether that is a change. */
export interface AssigneePlan {
	holding: BlockHolding;
	changed: boolean;
}

/** Sets the person responsible. The same assignee changes nothing. */
export function planSetAssignee(current: BlockHolding, assignee: string): AssigneePlan {
	const normalized = normalizeAssignee(assignee);
	return {
		holding: { assignee: normalized, claim: current.claim },
		changed: current.assignee !== normalized,
	};
}

/** Removes the assignee. An issue without one changes nothing. */
export function planClearAssignee(current: BlockHolding): AssigneePlan {
	return { holding: { assignee: undefined, claim: current.claim }, changed: current.assignee !== undefined };
}

export interface ClaimPlan {
	holding: BlockHolding;
	claim: BlockClaim;
	outcome: ClaimOutcome;
	previousClaimedBy?: string;
	takeoverReason?: string;
}

/**
 * A claim judged at `request.now` by the rules of the local store. Throws InvalidTaskFieldError for a bad request and TaskClaimedError
 * for a live lease held by someone else (or by the same worker without `renew`). A renewal keeps `claimedAt`.
 */
export function planClaim(taskId: string, current: BlockHolding, request: ClaimRequest): ClaimPlan {
	const normalized = normalizeClaimRequest(request);
	const held = current.claim;
	const decision = decideClaim(taskId, held ?? {}, normalized);
	const claimedAt = decision.outcome === 'renewed' && held?.claimedAt !== undefined ? held.claimedAt : normalized.now;
	// The holder of this claim replaces the previous one; a renewal that names none keeps the one the block has.
	const holder = normalized.holder ?? (decision.outcome === 'renewed' ? held?.holder : undefined);
	const claim: BlockClaim = {
		claimedBy: normalized.claimedBy,
		claimedAt,
		leaseUntil: normalized.leaseUntil,
		...(holder === undefined ? {} : { holder }),
	};
	return {
		holding: { assignee: current.assignee, claim },
		claim,
		outcome: decision.outcome,
		...(decision.previousClaimedBy === undefined ? {} : { previousClaimedBy: decision.previousClaimedBy }),
		...(decision.takeoverReason === undefined ? {} : { takeoverReason: decision.takeoverReason }),
	};
}

/**
 * Gives the claim up. Nobody holding it is a TaskNotClaimedError; with `claimedBy`, another holder needs `force`
 * (TaskReleaseRefusedError). Returns the holder it was, and the block without the claim.
 */
export function planRelease(
	taskId: string,
	current: BlockHolding,
	options: { claimedBy?: string; force?: boolean } = {}
): { previousClaimedBy: string; holding: BlockHolding } {
	const held = current.claim;
	if (held === undefined) throw new TaskNotClaimedError(taskId);
	if (options.claimedBy !== undefined && options.force !== true) {
		const requestedBy = normalizeAssignee(options.claimedBy);
		if (requestedBy !== held.claimedBy) throw new TaskReleaseRefusedError(taskId, held.claimedBy, requestedBy);
	}
	return { previousClaimedBy: held.claimedBy, holding: { assignee: current.assignee, claim: undefined } };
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
