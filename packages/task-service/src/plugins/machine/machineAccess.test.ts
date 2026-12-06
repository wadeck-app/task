// The state / cause / actor / fix an AGENT reads for every way a request to a peer can fail: one test per state wording.
import { describe, expect, it } from 'vitest';

import type { AccessAdvice, AccessState } from '../kinds.js';
import { createMachineTransport } from './machineTransport.js';
import type { MachineSettings } from './machineTransport.js';
import type { MachineOutcome, MachineRunner } from './machineRunner.js';

const SETTINGS: MachineSettings = {
	peer: 'thinkcentre',
	project: 'shop',
	wake: 'auto',
	timeoutSeconds: 60,
	approvalWaitSeconds: 120,
};
const ENTRY =
	'machine admin allow thinkcentre --stdin json --stdin-max 64k --stdin-chars utf8-text -- "task serve -p <p:name> --stdio"';

const runnerOf = (outcome: MachineOutcome): MachineRunner => ({ run: () => Promise.resolve(outcome) });

/** The advice the transport attached to the error of a request that failed with this outcome. */
async function adviceOf(
	outcome: MachineOutcome,
	settings: MachineSettings = SETTINGS,
	held = false
): Promise<AccessAdvice> {
	const transport = createMachineTransport(
		settings,
		runnerOf(outcome),
		held ? { progress: () => undefined } : undefined
	);
	try {
		await transport.fetch('/v1/info');
	} catch (error) {
		const access = (error as { access?: AccessAdvice }).access;
		if (access === undefined) throw new Error(`the error carries no access advice: ${String(error)}`);
		return access;
	}
	throw new Error('expected a failure');
}

const coded = (code: string, stderr = 'the sentence of machine'): Extract<MachineOutcome, { kind: 'failed' }> => ({
	kind: 'failed',
	code,
	stderr,
});

describe('needs-allow-entry: the peer has no entry, or a too narrow one (the admin of the peer acts)', () => {
	it('refused:not-allowed outside a check: nothing was ever approved, the admin signs the entry, then the check is re-run', async () => {
		const advice = await adviceOf(coded('refused:not-allowed'));

		expect(advice.state).toBe('needs-allow-entry');
		expect(advice.cause).toContain('thinkcentre allows no entry for `task serve`');
		expect(advice.cause).toContain('nothing was ever approved there');
		expect(advice.actor).toBe('the admin of thinkcentre, on the machine that holds its admin key');
		expect(advice.fix).toEqual([ENTRY, 'task strategy check']);
	});

	it('a machine CLI of this computer that cannot declare the input cannot hold the request: the cause says to update it', async () => {
		const advice = await adviceOf({ ...coded('refused:not-allowed'), inputDeclaration: 'unsupported' }, SETTINGS, true);

		expect(advice.state).toBe('needs-allow-entry');
		expect(advice.cause).toContain('too old to hold a first request');
	});

	it('an older machine that only says "refused by" in text is the same state', async () => {
		const advice = await adviceOf({ kind: 'failed', stderr: 'refused by thinkcentre: not-listed' });

		expect(advice.state).toBe('needs-allow-entry');
		expect(advice.fix).toEqual([ENTRY, 'task strategy check']);
	});

	it('refused:input-not-allowed: the entry has no input, so it is listed, withdrawn and signed again', async () => {
		const advice = await adviceOf(coded('refused:input-not-allowed'));

		expect(advice.state).toBe('needs-allow-entry');
		expect(advice.cause).toContain('declares no input');
		expect(advice.fix).toEqual([
			'machine admin allow thinkcentre --list   # the numbered entries',
			'machine admin allow thinkcentre --remove --index <n>   # the entry that has no input',
			ENTRY,
			'task strategy check',
		]);
	});

	it.each([
		['refused:input-too-large', 'allows less input than the 64k'],
		['refused:input-chars', '--stdin-chars utf8-text'],
	])('%s: the entry is too narrow, the admin signs the right one', async (code, cause) => {
		const advice = await adviceOf(coded(code));

		expect(advice.state).toBe('needs-allow-entry');
		expect(advice.cause).toContain(cause);
		expect(advice.fix).toEqual([ENTRY, 'task strategy check']);
	});
});

describe('waiting-owner-approval: the request was held and nobody answered', () => {
	it('in a check that holds the request: the owner approves on the peer while the check waits (or signs the entry)', async () => {
		const advice = await adviceOf({ ...coded('refused:not-allowed'), inputDeclaration: 'sent' }, SETTINGS, true);

		expect(advice.state).toBe('waiting-owner-approval');
		expect(advice.cause).toContain('held a request there for 120 s and nobody approved it (the request has ended)');
		expect(advice.actor).toContain('the owner of thinkcentre, on thinkcentre');
		expect(advice.fix[0]).toBe(
			'task strategy check   # then approve the held request on thinkcentre while it waits'
		);
		expect(advice.fix[1]).toContain(ENTRY);
	});

	it('the wait it names is the configured one', async () => {
		const advice = await adviceOf(
			{ ...coded('refused:not-allowed'), inputDeclaration: 'sent' },
			{ ...SETTINGS, approvalWaitSeconds: 45 },
			true
		);

		expect(advice.cause).toContain('for 45 s');
	});
});

describe('peer-unreachable: nothing answered, or the name is not a machine known here', () => {
	it('unreachable with wake auto: the owner or the user checks power and the wake setting; ping needs no entry', async () => {
		const advice = await adviceOf(coded('unreachable', 'could not connect to thinkcentre'));

		expect(advice.state).toBe('peer-unreachable');
		expect(advice.cause).toBe('could not connect to thinkcentre');
		expect(advice.actor).toContain('the owner of thinkcentre');
		expect(advice.fix).toEqual([
			'machine ping thinkcentre   # needs no allow entry',
			'machine wake-info thinkcentre',
			'task strategy check',
		]);
	});

	it('unreachable with wake: never says nothing tried to wake it, and the user wakes it', async () => {
		const advice = await adviceOf(coded('unreachable', 'no answer'), { ...SETTINGS, wake: 'never' });

		expect(advice.state).toBe('peer-unreachable');
		expect(advice.actor).toContain('wake: never is set: nothing woke the peer');
		expect(advice.fix).toEqual(['machine wake thinkcentre', 'task strategy check']);
	});

	it('unknown-machine is a mistake of the name here: the user of this computer lists the machines', async () => {
		const advice = await adviceOf(coded('unknown-machine'));

		expect(advice.state).toBe('peer-unreachable');
		expect(advice.cause).toBe('thinkcentre is not a machine known on this computer');
		expect(advice.actor).toBe('the user of this computer');
		expect(advice.fix[0]).toContain('machine list');
	});

	it('a timeout of the whole request is no answer in time', async () => {
		const advice = await adviceOf(coded('timeout'));

		expect(advice.state).toBe('peer-unreachable');
		expect(advice.cause).toBe('no answer from thinkcentre within 60 s');
	});

	it('a request cut by the time limit (outcome timeout) is the same', async () => {
		const advice = await adviceOf({ kind: 'timeout' });

		expect(advice.state).toBe('peer-unreachable');
		expect(advice.cause).toContain('within 60 s');
	});
});

describe('unsupported-machine-version: a machine CLI is too old, here or there', () => {
	it('target-too-old: the owner of the peer updates machine there', async () => {
		const advice = await adviceOf(coded('target-too-old'));

		expect(advice.state).toBe('unsupported-machine-version');
		expect(advice.actor).toBe('the owner of thinkcentre, on thinkcentre');
		expect(advice.fix).toEqual([
			'machine cli update   # on thinkcentre: version 2026.11.28-239 or later',
			'task strategy check',
		]);
	});

	it('refused:input-declaration-missing is a mismatch: the user updates both CLIs here', async () => {
		const advice = await adviceOf(coded('refused:input-declaration-missing'));

		expect(advice.state).toBe('unsupported-machine-version');
		expect(advice.actor).toBe('the user of this computer');
		expect(advice.fix).toEqual(['machine cli update', 'task cli update', 'task strategy check']);
	});
});

describe('refused-by-owner: an allow entry cannot fix it', () => {
	it('refused:deny-listed: only the owner of the peer can lift the block, no allow entry is offered', async () => {
		const advice = await adviceOf(coded('refused:deny-listed', 'blocked: task serve'));

		expect(advice.state).toBe('refused-by-owner');
		expect(advice.cause).toContain('thinkcentre blocked `task serve` in its allow list: blocked: task serve');
		expect(advice.actor).toContain('the owner of thinkcentre, on thinkcentre');
		expect(advice.fix).toHaveLength(1);
		expect(advice.fix.join(' ')).not.toContain('machine admin allow');
	});

	it('denied: the owner said no; the entry is offered only if the owner agrees', async () => {
		const advice = await adviceOf(coded('denied'));

		expect(advice.state).toBe('refused-by-owner');
		expect(advice.cause).toBe('the owner of thinkcentre denied the request');
		expect(advice.fix[0]).toContain('only if the owner agrees');
		expect(advice.fix[1]).toBe('task strategy check');
	});
});

describe('unknown: a failure task cannot classify says so and quotes it', () => {
	it.each<[string, string]>([
		['refused:other', 'refused for a reason other than the allow list'],
		['refused:input-format', 'found the request malformed'],
		['failed', 'machine run failed before the command ran (code failed)'],
		['usage', 'machine run failed before the command ran (code usage)'],
		['some-code-of-a-newer-machine', '(code some-code-of-a-newer-machine)'],
	])('%s', async (code, cause) => {
		const advice = await adviceOf(coded(code));

		expect(advice.state).toBe<AccessState>('unknown');
		expect(advice.cause).toContain(cause);
		expect(advice.fix.length).toBeGreaterThan(0);
	});

	it('task serve exiting with an error on the peer: the admin of the peer checks task there', async () => {
		const advice = await adviceOf({
			kind: 'ran',
			exitCode: 127,
			stdout: '',
			stderr: 'task: not found',
			timedOut: false,
			truncated: false,
		});

		expect(advice.state).toBe('unknown');
		expect(advice.cause).toBe('task serve --stdio exited 127 on thinkcentre: task: not found');
		expect(advice.actor).toBe('the admin of thinkcentre, on thinkcentre');
		expect(advice.fix).toEqual([
			'task -v   # on thinkcentre: task must be installed and recent',
			'project list   # on thinkcentre: the project shop must exist',
			'task strategy check',
		]);
	});
});

describe('the words of the refusal hints agree with the advice', () => {
	it('the hint of a refusal names the same entry command as the first fix of needs-allow-entry', async () => {
		const transport = createMachineTransport(SETTINGS, runnerOf(coded('refused:not-allowed')));
		const error = await transport.fetch('/v1/info').catch((caught: unknown) => caught as Error & { hint?: string; access?: AccessAdvice });

		expect((error as { hint?: string }).hint).toContain((error as { access?: AccessAdvice }).access?.fix[0] ?? 'missing');
	});
});
