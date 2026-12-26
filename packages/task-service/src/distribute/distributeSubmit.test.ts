import { submitClaim, submitTaskCommand } from './distributeSubmit.js';
import type { MachineExec, MachineExecResult } from './machineWire.js';
import { selectWorker } from './workerSelect.js';

function exec(result: Partial<MachineExecResult>): MachineExec & { calls: Array<{ args: string[]; stdin?: string }> } {
	const calls: Array<{ args: string[]; stdin?: string }> = [];
	const fn = ((args: string[], stdin?: string) => {
		calls.push({ args, ...(stdin === undefined ? {} : { stdin }) });
		return Promise.resolve({ exitCode: 0, stdout: '', stderr: '', ...result });
	}) as MachineExec & { calls: typeof calls };
	fn.calls = calls;
	return fn;
}

describe('submitClaim (machine distribute)', () => {
	it('submits the typed claim command and reads the answer', async () => {
		const e = exec({ stdout: JSON.stringify({ id: 'c1', state: 'done', index: 24 }) });
		const out = await submitClaim(e, { project: 'distribute-itest', task: '1hokiamk', claimant: 'mac-m2' });
		expect(out).toEqual({ id: 'c1', state: 'done', index: 24 });
		expect(e.calls[0]!.args).toEqual([
			'distribute', '--json', '--', '<@task>', 'claim', '-p', 'distribute-itest', '--schema', '1', '--task', '1hokiamk', '--claimant', 'mac-m2',
		]);
	});

	it('a tool verdict (refused) is reported, not thrown', async () => {
		const e = exec({ stdout: JSON.stringify({ id: 'c2', state: 'done', reason: 'refused by the tool: Error: task x is already claimed by alice', index: 25 }) });
		const out = await submitClaim(e, { project: 'p', task: 't', claimant: 'bob' });
		expect(out.refused).toContain('already claimed by alice');
	});

	it('a pending command is reported as pending', async () => {
		const e = exec({ stdout: JSON.stringify({ id: 'c3', state: 'pending' }) });
		expect((await submitClaim(e, { project: 'p', task: 't', claimant: 'bob' })).state).toBe('pending');
	});

	it('refuses a word that cannot go in a replicated command, before any call', async () => {
		const e = exec({});
		await expect(submitClaim(e, { project: 'p', task: 't', claimant: 'bob; rm' })).rejects.toThrow(/cannot go in a replicated command/);
		expect(e.calls).toEqual([]);
	});

	it('a failed machine distribute is an error with the fix', async () => {
		await expect(submitTaskCommand(exec({ exitCode: 1, stderr: 'daemon not running' }), ['claim'])).rejects.toThrow(/daemon not running/);
		await expect(submitTaskCommand(exec({ stdout: 'not json' }), ['claim'])).rejects.toThrow(/unexpected/);
	});
});

describe('selectWorker (flow worker select)', () => {
	it('returns the chosen worker', async () => {
		const e = exec({ stdout: JSON.stringify({ worker: 'mac-m2', asleep: true }) });
		expect(await selectWorker(e, 'sandbox@1.2.3', 'todo', ['thinkcentre'])).toEqual({ kind: 'worker', worker: 'mac-m2', asleep: true });
		expect(e.calls[0]!.args).toEqual(['worker', 'select', 'sandbox@1.2.3', 'todo', '--exclude', 'thinkcentre', '--json']);
	});

	it('returns pending with the reason', async () => {
		const e = exec({ stdout: JSON.stringify({ pending: true, reason: 'no registered worker can run f in p' }) });
		expect(await selectWorker(e, 'f', 'p')).toEqual({ kind: 'pending', reason: 'no registered worker can run f in p' });
	});

	it('a failing flow or an unexpected answer is an error naming the output', async () => {
		await expect(selectWorker(exec({ exitCode: 1, stderr: 'no worker announced itself yet' }), 'f', 'p')).rejects.toThrow(/no worker announced itself yet/);
		await expect(selectWorker(exec({ stdout: '{}' }), 'f', 'p')).rejects.toThrow(/unexpected/);
	});

	it('refuses a flow word with a shell character', async () => {
		await expect(selectWorker(exec({}), 'f; x', 'p')).rejects.toThrow(/cannot go in a flow command/);
	});
});
