/**
 * Subprocess test: an answer larger than a pipe buffer (65536 bytes) arrives whole. Only Linux and macOS write pipes
 * asynchronously: on Windows this passes with or without the flush.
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

describe('large output (subprocess)', () => {
	it('gives the whole JSON of a task with 100 000 characters of comments', async () => {
		iso = createIsolatedCliEnv();
		const projectDir = join(iso.root, 'work');
		mkdirSync(projectDir, { recursive: true });
		await addProject(defaultRegistryDir(iso.env), { name: 'bigproj', path: projectDir });
		const cli = (...args: string[]) => spawnIsolated(cliBundle(), ['-p', 'bigproj', ...args], iso!);
		const { id } = JSON.parse(cli('new', 'big').stdout) as { id: string };
		for (let i = 0; i < 10; i++) {
			expect(cli('comment', id, 'x'.repeat(10_000)).status).toBe(0);
		}

		const shown = cli('show', id, '--json');

		expect(shown.status, shown.stderr).toBe(0);
		expect((JSON.parse(shown.stdout) as { comments: unknown[] }).comments).toHaveLength(10);
	});
});
