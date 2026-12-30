import { describe, expect, it } from 'vitest';

import {
	DistributedWriteFailedError,
	DistributedWriteRefusedError,
	WriteBlockedError,
	WriteOutcomeUnknownError,
} from '@wadeck-app/task-core';
import type { MachineReport } from '@wadeck-app/task-core';

import { judge } from './verdict.js';

const m = (machine: string, state: string, reason?: string): MachineReport => ({
	machine,
	state,
	...(reason === undefined ? {} : { reason }),
});
const run =
	(machines: MachineReport[], complete = true) =>
	() =>
		judge({ id: 'op-1', complete, machines });
function thrown(fn: () => unknown): Error {
	try {
		fn();
	} catch (error) {
		return error as Error;
	}
	throw new Error('nothing was thrown');
}

describe('verdict: first match wins', () => {
	it('every awake machine applied: applied, sleepers deferred, ignored listed and not judged', () => {
		expect(
			judge({
				id: 'op-1',
				complete: true,
				machines: [
					m('a', 'applied'),
					m('b', 'pending-delivered-on-wake'),
					m('c', 'ignored'),
					m('d', 'applied'),
				],
			})
		).toEqual({ operationId: 'op-1', appliedOn: ['a', 'd'], deferredOn: ['b'], ignoredOn: ['c'] });
	});

	it('one failed: failed, naming who applied it, whatever else was answered', () => {
		const error = thrown(run([m('a', 'applied'), m('b', 'failed', 'lock'), m('c', 'blocked'), m('d', 'refused')]));
		expect(error).toBeInstanceOf(DistributedWriteFailedError);
		expect((error as DistributedWriteFailedError).appliedOn).toEqual(['a']);
		expect((error as DistributedWriteFailedError).divergence).toBe(false);
		expect(error.message).toContain('b: failed (lock)');
		expect(error.message).toContain('Do not resubmit blindly');
	});

	it('applied and refused mixed: a divergence', () => {
		const error = thrown(run([m('a', 'applied'), m('b', 'refused', 'closed')]));
		expect(error).toBeInstanceOf(DistributedWriteFailedError);
		expect((error as DistributedWriteFailedError).divergence).toBe(true);
	});

	it('all refused: refused with the reason of the machines', () => {
		const error = thrown(run([m('a', 'refused', 'task x not found'), m('b', 'pending-delivered-on-wake')]));
		expect(error).toBeInstanceOf(DistributedWriteRefusedError);
		expect(error.message).toContain('refused: task x not found');
	});

	it('refused by every awake machine while some sleep: names the sleepers', () => {
		const error = thrown(
			run([m('a', 'refused', 'closed'), m('b', 'pending-delivered-on-wake'), m('c', 'pending-delivered-on-wake')])
		);
		expect(error.message).toBe(
			'refused: closed. Asleep, not judged yet: b, c. They receive the write when they wake and may apply it.'
		);
		expect(thrown(run([m('a', 'refused', 'closed')])).message).toBe('refused: closed');
	});

	it('this machine ignored: the fix is the registration, and names no setting that does not exist', () => {
		const error = thrown(run([{ ...m('a', 'ignored'), self: true }, m('b', 'applied')])) as WriteOutcomeUnknownError;
		expect(error.hint).toContain('project add');
		expect(error.hint).not.toContain('ignoreProjects');
	});

	it('blocked: not final, do not resend, with the retry and skip commands', () => {
		const error = thrown(run([m('a', 'applied'), m('b', 'blocked', 'disk full')])) as WriteBlockedError;
		expect(error).toBeInstanceOf(WriteBlockedError);
		expect(error.message).toContain('may apply after a retry, do not resend');
		expect(error.message).toContain('b: blocked (disk full)');
		expect(error.hint).toContain('distribute retry task');
		expect(error.hint).toContain('distribute skip task op-1');
	});

	it.each([
		['an unreachable machine', [m('a', 'applied'), m('b', 'unreachable')], true],
		['a machine still awaited', [m('a', 'applied'), m('b', 'awaiting')], true],
		['an incomplete answer', [m('a', 'applied')], false],
		['a state this version does not know', [m('a', 'applied'), m('b', 'rebooting')], true],
		['nobody applied it', [m('a', 'pending-delivered-on-wake'), m('b', 'ignored')], true],
		['no machine at all', [], true],
	])('%s: unknown, never a success', (_name, machines, complete) => {
		const error = thrown(run(machines, complete));
		expect(error).toBeInstanceOf(WriteOutcomeUnknownError);
		expect(error.message).toContain('op-1');
		expect(error.message).toContain('do not resubmit blindly');
	});

	it('bounds and cleans the reasons it repeats', () => {
		const error = thrown(run([m('a', 'failed', `x\u0007\n${'y'.repeat(2000)}`)]));
		expect(error.message.length).toBeLessThan(700);
		expect([...error.message].every(c => c >= ' ')).toBe(true);
	});
});

describe('actor states and the own machine', () => {
	it('unavailable: not applied yet, redelivered, do not resend', () => {
		const error = thrown(run([m('a', 'applied'), m('b', 'unavailable', 'actor "task" is unavailable')], false));
		expect(error).toBeInstanceOf(WriteBlockedError);
		expect((error as WriteBlockedError).hint).toContain('delivered again');
	});

	it('blocked behind an earlier message: the retry names that message', () => {
		const error = thrown(run([{ ...m('a', 'blocked'), blockedOn: 'op-0' }], false)) as WriteBlockedError;
		expect(error.hint).toContain('machine distribute retry task op-0');
	});

	it.each(['ignored', 'pending-delivered-on-wake'])('this machine %s: not a success', state => {
		const error = thrown(run([{ ...m('a', state), self: true }, m('b', 'applied')]));
		expect(error).toBeInstanceOf(WriteOutcomeUnknownError);
		expect(error.message).toContain('this machine');
	});
});
