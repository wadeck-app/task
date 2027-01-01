import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runTaskCommand } from '../../TaskIndex.js';
import { registerTestProject } from '../testHelpers.js';

// `task new --requester <name>`: who asks, stored as the metadata key `requester`.

let tmpDir: string;

beforeEach(async () => {
	tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-hierarchy-test-'));
	await registerTestProject(tmpDir);
	vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

afterEach(() => {
	vi.restoreAllMocks();
	fs.rmSync(tmpDir, { recursive: true, force: true });
});

const run = (...args: string[]) => runTaskCommand(['new', ...args], tmpDir);

describe('task new --requester', () => {
	it('stores the requester, shows it in the JSON of the task and in task show', async () => {
		const created = await run('Please review', '--requester', 'factory-owner');

		expect(created.exitCode, created.output).toBe(0);
		const task = JSON.parse(created.output) as { id: string; meta?: Record<string, string> };
		expect(task.meta).toEqual({ requester: 'factory-owner' });
		const shown = JSON.parse((await runTaskCommand(['show', task.id, '--json'], tmpDir)).output) as {
			meta?: Record<string, string>;
		};
		expect(shown.meta).toEqual({ requester: 'factory-owner' });
	});

	it('works in any position and without it nothing is stored (never the OS user)', async () => {
		const first = await run('--requester', 'a', 'Text first');
		const plain = await run('Plain');

		expect((JSON.parse(first.output) as { meta?: unknown }).meta).toEqual({ requester: 'a' });
		expect(JSON.parse(plain.output)).not.toHaveProperty('meta');
	});

	it('--requester without a value is an error with the usage', async () => {
		const result = await run('Text', '--requester');

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('--requester requires a name');
		expect(result.output).toContain('--requester <name>');
	});

	it.each([
		['empty', '', /requester is empty/],
		['too long', 'x'.repeat(81), /maximum is 80/],
		['a control character', 'a\nb', /control character/],
	])('refuses a requester that is %s, creates nothing, and names the fix', async (_name, value, message) => {
		const result = await run('Text', '--requester', value);

		expect(result.exitCode).toBe(1);
		expect(result.output).toMatch(message);
		expect(result.output).toContain('--requester');
		expect(JSON.parse((await runTaskCommand(['list', '--json'], tmpDir)).output)).toHaveLength(0);
	});
});
