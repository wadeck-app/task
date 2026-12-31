import type { HolderProbe } from '../holder/holderProcess';
import {
	HOLDER_PID_MAX,
	HOLDER_TEXT_MAX,
	InvalidTaskFieldError,
	TaskClaimedError,
	decideClaim,
	normalizeClaimRequest,
	normalizeHolder,
} from './taskFields';
import type { ClaimHolder, ClaimRequest } from './taskFields';

// The holder of a claim and the takeover of a live lease whose holder process is gone: the rule is pure, the probe is injected.
const NOW = '2026-11-14T10:00:00.000Z';
const LIVE_UNTIL = '2026-11-14T10:30:00.000Z';
const LATER = '2026-11-14T12:00:00.000Z';
const holderOf = (extra: Partial<ClaimHolder> = {}): ClaimHolder => ({ host: 'box', pid: 100, ...extra });
const request = (extra: Partial<ClaimRequest> = {}): ClaimRequest => ({
	claimedBy: 'w2',
	now: NOW,
	leaseUntil: LATER,
	holder: holderOf({ pid: 200 }),
	...extra,
});
const held = (holder?: ClaimHolder) => ({
	assignee: 'w1',
	claimUntil: LIVE_UNTIL,
	...(holder === undefined ? {} : { holder }),
});
const probeOf = (answer: ReturnType<HolderProbe>) => {
	const seen: ClaimHolder[] = [];
	const probe: HolderProbe = holder => {
		seen.push(holder);
		return answer;
	};
	return { probe, seen };
};

describe('decideClaim over a live lease whose holder process may be gone', () => {
	it('takes it over when both holders are on the same host and the process is dead, and says which process', () => {
		const { probe, seen } = probeOf('dead');

		const decision = decideClaim('t1', held(holderOf()), request(), { probeHolder: probe });

		expect(decision).toMatchObject({ outcome: 'takeover', previousAssignee: 'w1' });
		expect(decision.takeoverReason).toContain('pid 100');
		expect(decision.takeoverReason).toContain('box');
		expect(seen).toEqual([holderOf()]);
	});

	it('does not take it over while the process is alive', () => {
		const { probe } = probeOf('alive');

		expect(() => decideClaim('t1', held(holderOf()), request(), { probeHolder: probe })).toThrow(TaskClaimedError);
	});

	it('does not take it over when the probe cannot tell (unknown): never a guess', () => {
		const { probe } = probeOf('unknown');

		expect(() => decideClaim('t1', held(holderOf()), request(), { probeHolder: probe })).toThrow(TaskClaimedError);
	});

	it('does not even ask about a holder on another host: only the end of the lease frees the task', () => {
		const { probe, seen } = probeOf('dead');

		expect(() =>
			decideClaim('t1', held(holderOf({ host: 'elsewhere' })), request(), { probeHolder: probe })
		).toThrow(TaskClaimedError);
		expect(seen).toEqual([]);
	});

	it('tells two machines with the same host name apart by the machine id when both have one', () => {
		const { probe } = probeOf('dead');

		expect(() =>
			decideClaim('t1', held(holderOf({ machineId: 'm1' })), request({ holder: holderOf({ machineId: 'm2' }) }), {
				probeHolder: probe,
			})
		).toThrow(TaskClaimedError);
		expect(
			decideClaim('t1', held(holderOf({ machineId: 'm1' })), request({ holder: holderOf({ machineId: 'm1' }) }), {
				probeHolder: probe,
			}).outcome
		).toBe('takeover');
	});

	it('needs a holder on both sides, and a pid on the stored one', () => {
		const { probe, seen } = probeOf('dead');

		expect(() => decideClaim('t1', held(), request(), { probeHolder: probe })).toThrow(TaskClaimedError);
		expect(() =>
			decideClaim('t1', held(holderOf()), request({ holder: undefined }), { probeHolder: probe })
		).toThrow(TaskClaimedError);
		expect(() => decideClaim('t1', held({ host: 'box' }), request(), { probeHolder: probe })).toThrow(
			TaskClaimedError
		);
		expect(seen).toEqual([]);
	});

	it('lets the same name claim again (a restarted worker) when its own old process is gone, saying so', () => {
		const { probe } = probeOf('dead');

		const decision = decideClaim('t1', held(holderOf()), request({ claimedBy: 'w1' }), { probeHolder: probe });

		expect(decision.outcome).toBe('claimed');
		expect(decision.takeoverReason).toContain('pid 100');
		expect(decision.previousAssignee).toBeUndefined();
	});

	it('still refuses the same name without --renew when its process is alive', () => {
		const { probe } = probeOf('alive');

		const error = (() => {
			try {
				decideClaim('t1', held(holderOf()), request({ claimedBy: 'w1' }), { probeHolder: probe });
			} catch (e) {
				return e as TaskClaimedError;
			}
			throw new Error('expected a refusal');
		})();

		expect(error.ownLease).toBe(true);
	});

	it('never asks when the lease is over (the end of the lease already frees the task) or when the task is free', () => {
		const { probe, seen } = probeOf('dead');

		const over = decideClaim('t1', held(holderOf()), request({ now: '2026-11-14T11:00:00.000Z' }), {
			probeHolder: probe,
		});
		const free = decideClaim('t1', {}, request(), { probeHolder: probe });

		expect(over).toEqual({ outcome: 'takeover', previousAssignee: 'w1' });
		expect(free).toEqual({ outcome: 'claimed' });
		expect(seen).toEqual([]);
	});

	it('a renewal needs no probe', () => {
		const { probe, seen } = probeOf('dead');

		expect(
			decideClaim('t1', held(holderOf()), request({ claimedBy: 'w1', renew: true }), { probeHolder: probe })
		).toEqual({
			outcome: 'renewed',
		});
		expect(seen).toEqual([]);
	});

	it('uses the OS of this machine by default: a pid that does not exist on another host is left alone, a bogus holder is never taken over', () => {
		// "elsewhere" is not this machine: the default probe answers unknown, so the live lease stands
		expect(() =>
			decideClaim(
				't1',
				held(holderOf({ host: 'elsewhere', pid: 2_000_000_000 })),
				request({ holder: holderOf({ host: 'elsewhere' }) })
			)
		).toThrow(TaskClaimedError);
	});
});

describe('normalizeHolder and the holder of normalizeClaimRequest', () => {
	it('trims the texts, keeps only the known fields and leaves absent ones absent', () => {
		expect(normalizeHolder({ host: ' box ', sessionId: ' s ' })).toEqual({ host: 'box', sessionId: 's' });
		expect(normalizeHolder({ host: 'box', pid: 5, procStart: 'x', machineId: 'm' })).toEqual({
			host: 'box',
			pid: 5,
			procStart: 'x',
			machineId: 'm',
		});
	});

	it.each([
		[{ host: '' }, 'host'],
		[{ host: 'a\nb' }, 'host'],
		[{ host: 'x'.repeat(HOLDER_TEXT_MAX + 1) }, 'host'],
		[{ host: 'box', sessionId: ' ' }, 'sessionId'],
		[{ host: 'box', pid: 0 }, 'pid'],
		[{ host: 'box', pid: 1.5 }, 'pid'],
		[{ host: 'box', pid: HOLDER_PID_MAX + 1 }, 'pid'],
	])('refuses %j as an invalid holder naming %s', (holder, what) => {
		const error = (() => {
			try {
				normalizeHolder(holder as ClaimHolder);
			} catch (e) {
				return e as InvalidTaskFieldError;
			}
			throw new Error('expected a refusal');
		})();

		expect(error).toBeInstanceOf(InvalidTaskFieldError);
		expect(error.field).toBe('holder');
		expect(error.message).toContain(what);
		expect(error.hint).not.toBe('');
	});

	it('normalizeClaimRequest normalizes the holder it carries and adds none it was not given', () => {
		expect(normalizeClaimRequest(request({ holder: { host: ' box ' } })).holder).toEqual({ host: 'box' });
		expect(normalizeClaimRequest(request({ holder: undefined }))).not.toHaveProperty('holder');
	});
});
