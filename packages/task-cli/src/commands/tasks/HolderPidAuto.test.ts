import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// `--holder-pid auto` of task claim and task next: the walk of the parent chain is task-core's (tested there); here the answer of the
// walk is injected, so the result does not depend on the process running the tests.
const found = vi.hoisted(() => ({ answer: 0 as number | string }));
vi.mock('@wadeck-app/task-core', async importOriginal => ({
	...(await importOriginal<typeof import('@wadeck-app/task-core')>()),
	findAgentSessionPid: () => found.answer,
}));

import { runTaskCommand } from '../../TaskIndex.js';
import type { CommandResult } from '../../cli/io/output.js';
import { registerTestProject } from '../../tests/testHelpers.js';
import { buildHolder } from './PriorityAssigneeCommands.js';

let root: string;
let dir: string;

beforeEach(async () => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-holder-auto-'));
	dir = path.join(root, 'work');
	await registerTestProject(dir);
	vi.stubEnv('TASK_WORKER', '');
});

afterEach(() => {
	vi.unstubAllEnvs();
	fs.rmSync(root, { recursive: true, force: true });
});

const run = (...args: string[]): Promise<CommandResult> => runTaskCommand(args, dir);
const json = (result: CommandResult): Record<string, any> => JSON.parse(result.output) as Record<string, any>;

async function newTask(): Promise<string> {
	const result = await run('new', 'Task');
	expect(result.exitCode, result.output).toBe(0);
	return json(result)['id'] as string;
}

describe('buildHolder with --holder-pid auto', () => {
	it('records the pid the walk found, with this host, and no other pid', () => {
		const holder = buildHolder('auto', 's-1', () => 2_000_000_000);

		expect(holder).toMatchObject({ host: os.hostname(), pid: 2_000_000_000, sessionId: 's-1' });
	});

	it('is the error text of the walk, not a holder, when no session is found', () => {
		expect(buildHolder('auto', undefined, () => 'no agent session: read 20 bash')).toBe('no agent session: read 20 bash');
	});

	it('a number is still checked, and its error now names auto', () => {
		expect(buildHolder('abc', undefined, () => 1)).toEqual(expect.stringContaining('or auto'));
	});
});

describe('--holder-pid auto on the commands', () => {
	it('task set-assignee --lease records the resolved pid of the agent session', async () => {
		const id = await newTask();
		found.answer = 2_000_000_000;

		const result = await run('set-assignee', id, 'bob', '--lease', '30m', '--holder-pid', 'auto', '--json');

		expect(result.exitCode, result.output).toBe(0);
		expect(json(result)['holder']).toMatchObject({ host: os.hostname(), pid: 2_000_000_000 });
	});

	it('task next takes it too', async () => {
		const id = await newTask();
		found.answer = 2_000_000_000;

		const body = json(await run('next', '--as', 'bob', '--holder-pid', 'auto', '--json'));

		expect(body['taskId']).toBe(id);
		expect(body['holder']).toMatchObject({ pid: 2_000_000_000 });
	});

	it('a walk that finds no session is exit 1 naming the fix, and nothing is claimed', async () => {
		const id = await newTask();
		found.answer = '--holder-pid auto found no agent session: the chain ends (read: 20 bash). Give the process id of the agent session yourself: --holder-pid <pid>.';

		const claim = await run('set-assignee', id, 'bob', '--lease', '30m', '--holder-pid', 'auto');
		const next = await run('next', '--as', 'bob', '--holder-pid', 'auto', '--json');

		expect(claim.exitCode).toBe(1);
		expect(claim.output).toContain('--holder-pid <pid>');
		expect(next.exitCode).toBe(1);
		expect(json(next)['error']).toContain('found no agent session');
		expect(json(await run('show', id))).not.toHaveProperty('assignee');
	});
});
