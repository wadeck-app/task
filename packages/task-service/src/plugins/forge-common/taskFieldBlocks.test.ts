import {
	InvalidTaskFieldError,
	TaskClaimedError,
	TaskNotClaimedError,
	TaskReleaseRefusedError,
	localHolderMachine,
} from '@wadeck-app/task-core';
import { describe, expect, it } from 'vitest';

import type { BlockClaim } from './managedBlock.js';
import { planClaim, planClearAssignee, planRelease, planSetAssignee, withHolding } from './taskFieldBlocks.js';

const NOW = '2026-11-14T10:00:00.000Z';
const HALF = '2026-11-14T10:15:00.000Z';
const END = '2026-11-14T10:30:00.000Z';
const LATER = '2026-11-14T12:00:00.000Z';

const FREE = { assignee: undefined, claim: undefined };
const held1 = (claim: BlockClaim) => ({ assignee: undefined, claim });
const CLAIM: BlockClaim = { claimedBy: 'w1', claimedAt: NOW, leaseUntil: END };

describe('planSetAssignee / planClearAssignee', () => {
	it('sets the person responsible and leaves the claim', () => {
		expect(planSetAssignee(FREE, ' alice ')).toEqual({ holding: { assignee: 'alice', claim: undefined }, changed: true });
		expect(planSetAssignee({ assignee: 'alice', claim: CLAIM }, 'bob')).toEqual({
			holding: { assignee: 'bob', claim: CLAIM },
			changed: true,
		});
	});

	it('the same assignee changes nothing', () => {
		expect(planSetAssignee({ assignee: 'alice', claim: CLAIM }, 'alice').changed).toBe(false);
	});

	it('refuses a blank or multi-line assignee', () => {
		expect(() => planSetAssignee(FREE, ' ')).toThrow(InvalidTaskFieldError);
		expect(() => planSetAssignee(FREE, 'a\nb')).toThrow(InvalidTaskFieldError);
	});

	it('clearing removes the assignee only, and changes something only when there was one', () => {
		expect(planClearAssignee({ assignee: 'alice', claim: CLAIM })).toEqual({
			holding: { assignee: undefined, claim: CLAIM },
			changed: true,
		});
		expect(planClearAssignee(held1(CLAIM)).changed).toBe(false);
	});
});

describe('planClaim', () => {
	it('a free issue is claimed with claimedAt = now', () => {
		expect(planClaim('7', FREE, { claimedBy: 'w1', leaseUntil: END, now: NOW })).toEqual({
			claim: { claimedBy: 'w1', claimedAt: NOW, leaseUntil: END },
			holding: { assignee: undefined, claim: { claimedBy: 'w1', claimedAt: NOW, leaseUntil: END } },
			outcome: 'claimed',
		});
	});

	it('a live lease of someone else is TaskClaimedError; force and an expired lease are takeovers naming the holder', () => {
		const held = held1({ claimedBy: 'w1', claimedAt: NOW, leaseUntil: END });
		expect(() => planClaim('7', held, { claimedBy: 'w2', leaseUntil: LATER, now: HALF })).toThrow(TaskClaimedError);
		const forced = planClaim('7', held, { claimedBy: 'w2', leaseUntil: LATER, now: HALF, force: true });
		expect(forced).toMatchObject({
			outcome: 'takeover',
			previousClaimedBy: 'w1',
			claim: { claimedBy: 'w2', claimedAt: HALF },
		});
		const expired = planClaim('7', held, { claimedBy: 'w2', leaseUntil: LATER, now: END });
		expect(expired).toMatchObject({ outcome: 'takeover', previousClaimedBy: 'w1' });
	});

	it('an issue somebody is responsible for is claimed, and they stay responsible', () => {
		const plan = planClaim('7', { assignee: 'alice', claim: undefined }, { claimedBy: 'w2', leaseUntil: END, now: NOW });
		expect(plan.outcome).toBe('claimed');
		expect(plan.holding).toMatchObject({ assignee: 'alice', claim: { claimedBy: 'w2' } });
	});

	it('the holder renews with renew (claimedAt kept) and is refused without it on a live lease', () => {
		const held = held1({ claimedBy: 'w1', claimedAt: NOW, leaseUntil: END });
		expect(() => planClaim('7', held, { claimedBy: 'w1', leaseUntil: LATER, now: HALF })).toThrow(TaskClaimedError);
		expect(planClaim('7', held, { claimedBy: 'w1', leaseUntil: LATER, now: HALF, renew: true })).toEqual({
			claim: { claimedBy: 'w1', claimedAt: NOW, leaseUntil: LATER },
			holding: { assignee: undefined, claim: { claimedBy: 'w1', claimedAt: NOW, leaseUntil: LATER } },
			outcome: 'renewed',
		});
	});

	it('keeps the holder in the claim: the request one replaces, a renewal without one keeps the block one, a takeover without one has none', () => {
		const held = held1({ claimedBy: 'w1', claimedAt: NOW, leaseUntil: END, holder: { host: 'box', pid: 5 } });

		expect(planClaim('7', FREE, { claimedBy: 'w1', leaseUntil: END, now: NOW, holder: { host: ' box ', pid: 9 } }).claim).toEqual({
			claimedBy: 'w1',
			claimedAt: NOW,
			leaseUntil: END,
			holder: { host: 'box', pid: 9 },
		});
		expect(planClaim('7', held, { claimedBy: 'w1', leaseUntil: LATER, now: HALF, renew: true }).claim.holder).toEqual(held.claim!.holder);
		expect(
			planClaim('7', held, { claimedBy: 'w1', leaseUntil: LATER, now: HALF, renew: true, holder: { host: 'box', pid: 6 } }).claim
				.holder
		).toEqual({ host: 'box', pid: 6 });
		expect(planClaim('7', held, { claimedBy: 'w2', leaseUntil: LATER, now: HALF, force: true }).claim).not.toHaveProperty('holder');
	});

	it('takes a live lease whose holder process of THIS machine is gone, and says why; a holder of another host is left alone', () => {
		const here = localHolderMachine();
		const orphan = { claimedBy: 'w1', claimedAt: NOW, leaseUntil: LATER, holder: { ...here, pid: 2_000_000_000 } };
		const away = { ...orphan, holder: { host: 'not-this-machine-at-all', pid: 2_000_000_000 } };

		const plan = planClaim('7', held1(orphan), { claimedBy: 'w2', leaseUntil: LATER, now: HALF, holder: here });

		expect(plan).toMatchObject({ outcome: 'takeover', previousClaimedBy: 'w1' });
		expect(plan.takeoverReason).toContain('2000000000');
		expect(() => planClaim('7', held1(away), { claimedBy: 'w2', leaseUntil: LATER, now: HALF, holder: { host: away.holder.host } })).toThrow(
			TaskClaimedError
		);
	});

	it('refuses a lease that does not end after now and a blank claimedBy before judging anything', () => {
		expect(() => planClaim('7', FREE, { claimedBy: 'w1', leaseUntil: NOW, now: NOW })).toThrow(
			InvalidTaskFieldError
		);
		expect(() => planClaim('7', FREE, { claimedBy: ' ', leaseUntil: END, now: NOW })).toThrow(
			InvalidTaskFieldError
		);
	});
});

describe('planRelease', () => {
	it('names the holder and keeps the assignee; no claim, or another holder without force, is refused', () => {
		const holding = { assignee: 'alice', claim: CLAIM };
		const released = { previousClaimedBy: 'w1', holding: { assignee: 'alice', claim: undefined } };
		expect(planRelease('7', holding)).toEqual(released);
		expect(planRelease('7', holding, { claimedBy: 'w1' })).toEqual(released);
		expect(planRelease('7', holding, { claimedBy: 'w2', force: true })).toEqual(released);
		expect(() => planRelease('7', { assignee: 'alice', claim: undefined })).toThrow(TaskNotClaimedError);
		expect(() => planRelease('7', holding, { claimedBy: 'w2' })).toThrow(TaskReleaseRefusedError);
	});
});

describe('withHolding', () => {
	it('sets or removes only the assignee and claim keys', () => {
		expect(withHolding({ meta: { a: '1' } }, { assignee: 'alice', claim: CLAIM })).toEqual({
			meta: { a: '1' },
			assignee: 'alice',
			claim: CLAIM,
		});
		expect(withHolding({ meta: { a: '1' }, assignee: 'alice', claim: CLAIM }, FREE)).toEqual({ meta: { a: '1' } });
		expect(withHolding(undefined, FREE)).toEqual({});
	});
});
