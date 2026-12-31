import {
	InvalidTaskFieldError,
	TaskClaimedError,
	TaskNotClaimedError,
	TaskReleaseRefusedError,
	localHolderMachine,
} from '@wadeck-app/task-core';
import { describe, expect, it } from 'vitest';

import type { BlockHolding } from './managedBlock.js';
import { planClaim, planClearAssignee, planRelease, planSetAssignee, withHolding } from './taskFieldBlocks.js';

const NOW = '2026-11-14T10:00:00.000Z';
const HALF = '2026-11-14T10:15:00.000Z';
const END = '2026-11-14T10:30:00.000Z';
const LATER = '2026-11-14T12:00:00.000Z';

const FREE: BlockHolding = { assignee: undefined, claim: undefined };
const leased = (assignee: string, leaseUntil = END): BlockHolding => ({ assignee, claim: { leaseUntil } });

describe('planSetAssignee / planClearAssignee', () => {
	it('sets the assignee without a lease', () => {
		expect(planSetAssignee('7', FREE, ' alice ', NOW)).toEqual({
			holding: { assignee: 'alice', claim: undefined },
			changed: true,
		});
		expect(planSetAssignee('7', leased('w1'), 'w1', HALF)).toEqual({
			holding: { assignee: 'w1', claim: undefined },
			changed: true,
		});
		expect(planSetAssignee('7', leased('w1'), 'bob', END).changed).toBe(true);
		expect(planSetAssignee('7', { assignee: 'alice', claim: undefined }, 'alice', NOW).changed).toBe(false);
	});

	it('a live lease of another name refuses, unless force or a matching expected', () => {
		expect(() => planSetAssignee('7', leased('w1'), 'bob', HALF)).toThrow(TaskClaimedError);
		expect(planSetAssignee('7', leased('w1'), 'bob', HALF, { force: true }).holding.assignee).toBe('bob');
		expect(planSetAssignee('7', leased('w1'), 'bob', HALF, { expected: 'w1' }).holding.assignee).toBe('bob');
		expect(() => planSetAssignee('7', leased('w1'), 'bob', HALF, { expected: 'x' })).toThrow(/as expected/);
	});

	it('refuses a blank or multi-line assignee', () => {
		expect(() => planSetAssignee('7', FREE, ' ', NOW)).toThrow(InvalidTaskFieldError);
		expect(() => planSetAssignee('7', FREE, 'a\nb', NOW)).toThrow(InvalidTaskFieldError);
	});

	it('clearing refuses a live lease and changes something only when there was an assignee', () => {
		expect(() => planClearAssignee('7', leased('w1'), HALF)).toThrow(TaskClaimedError);
		expect(planClearAssignee('7', leased('w1'), END)).toEqual({ holding: FREE, changed: true });
		expect(planClearAssignee('7', FREE, NOW).changed).toBe(false);
	});
});

describe('planClaim', () => {
	it('a free issue is taken under the lease', () => {
		expect(planClaim('7', FREE, { claimedBy: 'w1', leaseUntil: END, now: NOW })).toEqual({
			holding: leased('w1'),
			wrote: { assignee: 'w1', claimUntil: END },
			outcome: 'claimed',
		});
	});

	it('a live lease of someone else is TaskClaimedError; force, expected and an expired lease are takeovers naming the holder', () => {
		const held = leased('w1');
		const request = { claimedBy: 'w2', leaseUntil: LATER, now: HALF };
		expect(() => planClaim('7', held, request)).toThrow(TaskClaimedError);
		const taken = { outcome: 'takeover', previousAssignee: 'w1', wrote: { assignee: 'w2' } };
		expect(planClaim('7', held, { ...request, force: true })).toMatchObject(taken);
		expect(planClaim('7', held, { ...request, expected: 'w1' })).toMatchObject(taken);
		expect(planClaim('7', held, { ...request, now: END })).toMatchObject(taken);
	});

	it('an assignee without a lease holds nothing: the leased set replaces it', () => {
		const plan = planClaim('7', { assignee: 'alice', claim: undefined }, { claimedBy: 'w2', leaseUntil: END, now: NOW });
		expect(plan.outcome).toBe('claimed');
		expect(plan.holding).toEqual(leased('w2'));
	});

	it('the holder renews with renew and is refused without it on a live lease', () => {
		const request = { claimedBy: 'w1', leaseUntil: LATER, now: HALF };
		expect(() => planClaim('7', leased('w1'), request)).toThrow(TaskClaimedError);
		expect(planClaim('7', leased('w1'), { ...request, renew: true })).toEqual({
			holding: leased('w1', LATER),
			wrote: { assignee: 'w1', claimUntil: LATER },
			outcome: 'renewed',
		});
	});

	it('keeps the holder: the request one replaces, a renewal without one keeps the block one, a takeover without one has none', () => {
		const held: BlockHolding = { assignee: 'w1', claim: { leaseUntil: END, holder: { host: 'box', pid: 5 } } };
		const holderOf = (current: BlockHolding, request: Parameters<typeof planClaim>[2]) =>
			planClaim('7', current, request).holding.claim!.holder;
		const renew = { claimedBy: 'w1', leaseUntil: LATER, now: HALF, renew: true };

		expect(holderOf(FREE, { claimedBy: 'w1', leaseUntil: END, now: NOW, holder: { host: ' box ', pid: 9 } })).toEqual({
			host: 'box',
			pid: 9,
		});
		expect(holderOf(held, renew)).toEqual(held.claim!.holder);
		expect(holderOf(held, { ...renew, holder: { host: 'box', pid: 6 } })).toEqual({ host: 'box', pid: 6 });
		expect(holderOf(held, { claimedBy: 'w2', leaseUntil: LATER, now: HALF, force: true })).toBeUndefined();
	});

	it('takes a live lease whose holder process of THIS machine is gone, and says why; a holder of another host is left alone', () => {
		const here = localHolderMachine();
		const orphan: BlockHolding = {
			assignee: 'w1',
			claim: { leaseUntil: LATER, holder: { ...here, pid: 2_000_000_000 } },
		};
		const away: BlockHolding = {
			assignee: 'w1',
			claim: { leaseUntil: LATER, holder: { host: 'not-this-machine-at-all', pid: 2_000_000_000 } },
		};
		const request = { claimedBy: 'w2', leaseUntil: LATER, now: HALF, holder: here };

		const plan = planClaim('7', orphan, request);

		expect(plan).toMatchObject({ outcome: 'takeover', previousAssignee: 'w1' });
		expect(plan.takeoverReason).toContain('2000000000');
		expect(() => planClaim('7', away, request)).toThrow(TaskClaimedError);
	});

	it('refuses a lease that does not end after now and a blank name before judging anything', () => {
		expect(() => planClaim('7', FREE, { claimedBy: 'w1', leaseUntil: NOW, now: NOW })).toThrow(InvalidTaskFieldError);
		expect(() => planClaim('7', FREE, { claimedBy: ' ', leaseUntil: END, now: NOW })).toThrow(InvalidTaskFieldError);
	});
});

describe('planRelease', () => {
	it('unsets the named assignee; nobody, another name without force, or a live lease with neither is refused', () => {
		const released = { previousAssignee: 'w1', holding: FREE };
		expect(planRelease('7', leased('w1'), HALF, { claimedBy: 'w1' })).toEqual(released);
		expect(planRelease('7', leased('w1'), HALF, { claimedBy: 'w2', force: true })).toEqual(released);
		expect(planRelease('7', leased('w1'), END)).toEqual(released);
		expect(() => planRelease('7', leased('w1'), HALF)).toThrow(TaskClaimedError);
		expect(() => planRelease('7', FREE, NOW)).toThrow(TaskNotClaimedError);
		expect(() => planRelease('7', leased('w1'), HALF, { claimedBy: 'w2' })).toThrow(TaskReleaseRefusedError);
	});
});

describe('withHolding', () => {
	it('sets or removes only the assignee and claim keys', () => {
		const claim = { leaseUntil: END };
		expect(withHolding({ meta: { a: '1' } }, { assignee: 'alice', claim })).toEqual({
			meta: { a: '1' },
			assignee: 'alice',
			claim,
		});
		expect(withHolding({ meta: { a: '1' }, assignee: 'alice', claim }, FREE)).toEqual({ meta: { a: '1' } });
		expect(withHolding(undefined, FREE)).toEqual({});
	});
});
