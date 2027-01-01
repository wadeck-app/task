/**
 * Subprocess integration test for `task set-assignee --lease`: two real CLI processes, one after the other, on a local project of a throwaway
 * registry. The second worker meets the lease the first one took (the remaining time is in the message), and --force takes over.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { addProject, defaultRegistryDir } from '@wadeck-app/project-sdk';
import { afterEach, describe, expect, it } from 'vitest';

import { createIsolatedCliEnv, type IsolatedCliEnv, spawnIsolated } from '../../release/isolatedCliEnv.js';
import { cliBundle } from '../cliBundle.js';

let iso: IsolatedCliEnv | undefined;
afterEach(() => {
	iso?.cleanup();
	iso = undefined;
});

describe('task set-assignee --lease (subprocess)', () => {
	it('a second worker meets the live lease of the first, --force takes over, unset-assignee frees the task', async () => {
		iso = createIsolatedCliEnv({ extra: { TASK_WORKER: '' } });
		const projectDir = join(iso.root, 'work');
		mkdirSync(projectDir, { recursive: true });
		await addProject(defaultRegistryDir(iso.env), { name: 'claimproj', path: projectDir });
		const cli = (...args: string[]) => {
			const result = spawnIsolated(cliBundle(), ['-p', 'claimproj', ...args], iso!);
			return {
				exitCode: result.status,
				stdout: result.stdout,
				stderr: result.stderr,
				text: result.stdout + result.stderr,
			};
		};

		const created = cli('new', 'Task to claim');
		expect(created.exitCode, created.text).toBe(0);
		const id = (JSON.parse(created.stdout) as { id: string }).id;

		const lease = (name: string, ...more: string[]) => cli('set-assignee', id, name, '--lease', '5m', ...more);

		const first = lease('worker-1');
		expect(first.exitCode, first.text).toBe(0);
		expect(JSON.parse(first.stdout)).toMatchObject({ assignee: 'worker-1', outcome: 'claimed' });

		const second = lease('worker-2');
		expect(second.exitCode, second.text).toBe(1);
		expect(second.stderr).toContain('held by "worker-1"');
		expect(second.stderr).toMatch(/\(\d+m( \d+s)? left\)/);
		expect(second.stderr).toContain('--force');
		expect(second.stdout).toBe('');

		const forced = lease('worker-2', '--force');
		expect(forced.exitCode, forced.text).toBe(0);
		expect(JSON.parse(forced.stdout)).toMatchObject({ outcome: 'takeover', previousAssignee: 'worker-1' });

		const shown = JSON.parse(cli('show', id).stdout) as { assignee: string; leaseExpired: boolean };
		expect(shown).toMatchObject({ assignee: 'worker-2', leaseExpired: false });

		const released = cli('unset-assignee', id, '--expected', 'worker-2');
		expect(released.exitCode, released.text).toBe(0);
		expect(JSON.parse(released.stdout)).not.toHaveProperty('assignee');
	}, 120_000);
});
