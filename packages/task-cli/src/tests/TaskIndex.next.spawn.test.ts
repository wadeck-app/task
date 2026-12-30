/**
 * Subprocess integration test for `task list --available --order priority-then-oldest --json` and `task next`: real CLI processes on
 * a local project of a throwaway registry, 4 tasks of mixed priority and age.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { addProject, defaultRegistryDir } from '@wadeck-app/project-sdk';
import { afterEach, describe, expect, it } from 'vitest';

import { createIsolatedCliEnv, type IsolatedCliEnv, spawnIsolated } from '../release/isolatedCliEnv.js';
import { cliBundle } from './cliBundle.js';

let iso: IsolatedCliEnv | undefined;
afterEach(() => {
	iso?.cleanup();
	iso = undefined;
});

describe('task list --available / task next (subprocess)', () => {
	it('lists in priority-then-oldest order and next claims the head, then the following task, then reports nothing left', async () => {
		iso = createIsolatedCliEnv({ extra: { TASK_WORKER: '' } });
		const projectDir = join(iso.root, 'work');
		mkdirSync(projectDir, { recursive: true });
		await addProject(defaultRegistryDir(iso.env), { name: 'nextproj', path: projectDir });
		const cli = (...args: string[]) => {
			const result = spawnIsolated(cliBundle(), ['-p', 'nextproj', ...args], iso!);
			return {
				exitCode: result.status,
				stdout: result.stdout,
				stderr: result.stderr,
				text: result.stdout + result.stderr,
			};
		};
		const create = (title: string, priority: string): string => {
			const created = cli('new', title);
			expect(created.exitCode, created.text).toBe(0);
			const id = (JSON.parse(created.stdout) as { id: string }).id;
			const set = cli('set-priority', id, priority);
			expect(set.exitCode, set.text).toBe(0);
			return id;
		};

		// Created one after the other (each a process of its own): older first.
		const oldLow = create('old low', 'low');
		const oldHigh = create('old high', 'high');
		const midLow = create('mid low', 'low');
		const newHigh = create('new high', 'high');

		const listed = cli('list', '--available', '--order', 'priority-then-oldest', '--json');
		expect(listed.exitCode, listed.text).toBe(0);
		const rows = JSON.parse(listed.stdout) as Array<{ id: string; priority: string; status: string }>;
		expect(rows.map(row => [row.id, row.priority])).toEqual([
			[oldHigh, 'high'],
			[newHigh, 'high'],
			[oldLow, 'low'],
			[midLow, 'low'],
		]);

		const limited = cli('list', '--available', '--order', 'priority-then-oldest', '--limit', '1', '--json');
		expect((JSON.parse(limited.stdout) as Array<{ id: string }>).map(row => row.id)).toEqual([oldHigh]);

		const first = cli('next', '--as', 'worker-1', '--lease', '5m');
		expect(first.exitCode, first.text).toBe(0);
		expect(first.stdout).toMatch(new RegExp(`^claimed ${oldHigh} as worker-1 until \\S+Z \\(5m\\)\\s*$`));

		const second = JSON.parse(cli('next', '--as', 'worker-2', '--json').stdout) as {
			taskId: string;
			claimedBy: string;
		};
		expect(second).toMatchObject({ taskId: newHigh, claimedBy: 'worker-2' });

		const held = cli('list', '--priority', 'urgent,high,medium,low', '--json');
		const heldRows = (JSON.parse(held.stdout) as Array<{ id: string; claimedBy?: string; leaseExpired: boolean }>).filter(
			row => row.claimedBy === 'worker-1'
		);
		expect(heldRows).toMatchObject([{ id: oldHigh, leaseExpired: false }]);

		expect(cli('next', '--as', 'worker-3').stdout).toMatch(
			new RegExp(`^claimed ${oldLow} as worker-3 until \\S+Z \\(30m\\)\\s*$`)
		);
		expect(cli('next', '--as', 'worker-4').stdout).toMatch(new RegExp(`^claimed ${midLow} as worker-4`));

		const empty = cli('next', '--as', 'worker-5');
		expect(empty.exitCode, empty.text).toBe(0);
		expect(empty.stdout.trim()).toBe('no available task');
		expect(JSON.parse(cli('next', '--as', 'worker-5', '--json').stdout)).toEqual({
			task: null,
			lost: 0,
			skippedBlocked: 0,
		});
	}, 180_000);
});
