import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ADAPTER_SOURCE, stageAdapter } from './adapterScript.js';

describe('the staged distribute adapter', () => {
	let dir: string;
	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-cli-apply-adapter-'));
	});
	afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

	it('is written once and a second staging changes nothing', () => {
		const first = stageAdapter(dir);
		expect(first.changed).toBe(true);
		expect(fs.readFileSync(first.path, 'utf8')).toBe(ADAPTER_SOURCE);
		expect(stageAdapter(dir).changed).toBe(false);
	});

	it('maps MACHINE_LOG_* onto the generic task apply options and passes the exit code', () => {
		const file = stageAdapter(dir).path;
		// A fake `task` that prints its arguments, one per line, and exits 3.
		const fake = path.join(dir, 'fake-task.cjs');
		fs.writeFileSync(fake, "process.stdout.write(process.argv.slice(2).join('\\n')); process.exit(Number(process.env.FAKE_EXIT || 3));");
		const shim = path.join(dir, process.platform === 'win32' ? 'task.cmd' : 'task');
		fs.writeFileSync(shim, process.platform === 'win32' ? `@node "${fake}" %*\r\n` : `#!/bin/sh\nexec node "${fake}" "$@"\n`, { mode: 0o755 });
		const run = spawnSync(process.execPath, [file, 'apply', 'claim', '-p', 'shop', '--schema', '1', '--task', 'abcd1234', '--claimant', 'worker-1'], {
			encoding: 'utf8',
			env: {
				...process.env,
				TASK_BIN: shim,
				MACHINE_LOG_AT: '1766656800',
				MACHINE_LOG_PROPOSAL_ID: 'prop-1',
				MACHINE_LOG_PROPOSER: 'machine-a',
				MACHINE_LOG_SELF: 'machine-b',
				MACHINE_LOG_ORIGIN: 'spoof',
			},
		});
		// task apply refused (3) becomes machine's 10; unsupported (4) becomes 75.
		expect(run.status).toBe(10);
		for (const [taskCode, machineCode] of [[4, 75], [1, 1], [0, 0]] as const) {
			const again = spawnSync(process.execPath, [file, 'apply', 'new'], {
				encoding: 'utf8',
				env: { ...process.env, TASK_BIN: shim, FAKE_EXIT: String(taskCode), MACHINE_LOG_AT: '1766656800', MACHINE_LOG_PROPOSAL_ID: 'p', MACHINE_LOG_PROPOSER: 'a', MACHINE_LOG_SELF: 's' },
			});
			expect(again.status).toBe(machineCode);
		}
		expect(run.stdout.split('\n').map(line => line.trim())).toEqual([
			'apply', 'claim', '-p', 'shop', '--schema', '1', '--task', 'abcd1234', '--claimant', 'worker-1',
			'--entry', 'prop-1', '--at', '2025-12-25T10:00:00.000Z', '--actor', 'machine-a', '--self', 'machine-b',
		]);
	});

	it('names the missing variable and the fix, exit 1', () => {
		const file = stageAdapter(dir).path;
		const env = { ...process.env };
		delete env['MACHINE_LOG_PROPOSER'];
		const run = spawnSync(process.execPath, [file, 'apply', 'new'], { encoding: 'utf8', env: { ...env, MACHINE_LOG_AT: '1766656800', MACHINE_LOG_PROPOSAL_ID: 'p', MACHINE_LOG_SELF: 's' } });
		expect(run.status).toBe(1);
		expect(run.stderr).toContain('MACHINE_LOG_PROPOSER is not set');
		expect(run.stderr).toContain('fix:');
	});
});
