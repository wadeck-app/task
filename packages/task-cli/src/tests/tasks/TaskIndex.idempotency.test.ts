import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runTaskCommand } from '../../TaskIndex.js';
import { registerTestProject } from '../testHelpers.js';

// `task new --idempotency-key <key>`: a create that is safe to repeat.

const KEY = '3f2b6c1e-8d44-4f0a-9a57-0c1d2e3f4a5b';

interface Created {
	id: string;
	title?: string;
	duplicate?: boolean;
}

let tmpDir: string;
let stderr: string[];

beforeEach(async () => {
	tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-hierarchy-test-'));
	await registerTestProject(tmpDir);
	stderr = [];
	vi.spyOn(process.stderr, 'write').mockImplementation(chunk => {
		stderr.push(String(chunk));
		return true;
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	fs.rmSync(tmpDir, { recursive: true, force: true });
});

const run = (...args: string[]) => runTaskCommand(['new', ...args], tmpDir);
const list = async (): Promise<unknown[]> =>
	JSON.parse((await runTaskCommand(['list', '--json'], tmpDir)).output) as unknown[];

describe('task new --idempotency-key', () => {
	it('creates once, says duplicate: false, then answers the same task with duplicate: true and a line on stderr', async () => {
		const first = await run('Retry me', '--idempotency-key', KEY);
		const second = await run('Retry me', '--idempotency-key', KEY);

		expect(first.exitCode, first.output).toBe(0);
		expect(second.exitCode, second.output).toBe(0);
		const a = JSON.parse(first.output) as Created;
		const b = JSON.parse(second.output) as Created;
		expect(a.duplicate).toBe(false);
		expect(b).toMatchObject({ id: a.id, duplicate: true });
		expect(stderr.join('')).toContain('already created (same idempotency key)');
		expect(stderr.join('')).toContain(a.id);
		expect(await list()).toHaveLength(1);
	});

	it('keeps the JSON of a create without a key exactly as it was: no duplicate field, no stderr line', async () => {
		const result = await run('Plain');

		expect(result.exitCode).toBe(0);
		expect(JSON.parse(result.output)).not.toHaveProperty('duplicate');
		expect(stderr).toEqual([]);
	});

	it('refuses the same key with another text: exit 1, the reason and the fix', async () => {
		await run('First', '--idempotency-key', KEY);

		const result = await run('Second', '--idempotency-key', KEY);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('different task');
		expect(result.output).toContain('NEW key');
		expect(await list()).toHaveLength(1);
	});

	it('refuses a key that breaks the rules with the rule, and creates nothing', async () => {
		const result = await run('Task', '--idempotency-key', 'short');

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('5 characters');
		expect(result.output).toContain('UUID');
		expect(await list()).toHaveLength(0);
	});

	it('refuses a flag without its value, with the usage', async () => {
		const result = await run('Task', '--idempotency-key');

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('--idempotency-key requires a key');
		expect(result.output).toContain('Usage: task new');
	});

	it('answers the error as JSON with --json when the key is refused', async () => {
		const result = await runTaskCommand(['new', 'Task', '--idempotency-key', 'short', '--json'], tmpDir);

		expect(result.exitCode).toBe(1);
		expect(JSON.parse(result.output)).toMatchObject({ error: expect.stringContaining('5 characters') as unknown });
	});

	it('is documented in the help of task new', async () => {
		const result = await runTaskCommand(['--help'], tmpDir);

		expect(result.output).toContain('task new <text>');
		expect(result.output).toContain('--idempotency-key');
	});
});
