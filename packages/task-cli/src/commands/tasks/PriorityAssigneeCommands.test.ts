import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runTaskCommand } from '../../TaskIndex.js';
import { taskHelp } from '../../cli/parsing/help.js';
import type { CommandResult } from '../../cli/io/output.js';
import { registerTestProject } from '../../tests/testHelpers.js';

// task set-priority, unset-priority, set-assignee, unset-assignee and the lease fields of show.

let root: string;
let dir: string;

beforeEach(async () => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-fields-cmd-'));
	dir = path.join(root, 'work');
	await registerTestProject(dir);
	vi.stubEnv('TASK_WORKER', '');
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	fs.rmSync(root, { recursive: true, force: true });
});

const run = (...args: string[]): Promise<CommandResult> => runTaskCommand(args, dir);
const json = <T = Record<string, any>>(result: CommandResult): T => JSON.parse(result.output) as T;

async function newTask(title = 'Task'): Promise<string> {
	const result = await run('new', title);
	expect(result.exitCode, result.output).toBe(0);
	return json<{ id: string }>(result).id;
}

describe('task set-priority / unset-priority', () => {
	it('sets a priority of the project scale through a prefix and prints the task', async () => {
		const id = await newTask();

		const result = await run('set-priority', id.slice(0, 4), 'high');

		expect(result.exitCode, result.output).toBe(0);
		expect(json(result)).toMatchObject({ id, priority: 'high', description: 'Task' });
		expect(json(result)).not.toHaveProperty('revision');
		expect(json(await run('show', id))).toMatchObject({ priority: 'high' });
	});

	it('refuses a priority outside the scale naming the valid ones, exit 1, and JSON {error, hint}', async () => {
		const id = await newTask();

		const text = await run('set-priority', id, 'whenever');
		const asJson = await run('set-priority', id, 'whenever', '--json');

		expect(text.exitCode).toBe(1);
		expect(text.output).toContain('urgent');
		expect(json(asJson)).toHaveProperty('error');
		expect(json(await run('show', id))).not.toHaveProperty('priority');
	});

	it('needs an id and a priority', async () => {
		const result = await run('set-priority', 'abc');

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('Usage: task set-priority <id> <priority>');
	});

	it('unset-priority clears it; an unknown flag fails', async () => {
		const id = await newTask();
		await run('set-priority', id, 'low');

		const cleared = await run('unset-priority', id);

		expect(cleared.exitCode, cleared.output).toBe(0);
		expect(json(cleared)).not.toHaveProperty('priority');
		const bad = await run('unset-priority', id, '--bogus');
		expect(bad.exitCode).toBe(1);
		expect(bad.output).toContain('Usage: task unset-priority <id>');
	});
});

describe('task set-assignee / unset-assignee', () => {
	it('joins the words of the name with a space', async () => {
		const id = await newTask();

		const result = await run('set-assignee', id, 'Ada', 'Lovelace');

		expect(result.exitCode, result.output).toBe(0);
		expect(json(result)).toMatchObject({ id, assignee: 'Ada Lovelace' });
	});

	it('accepts a name starting with -- after a --', async () => {
		const id = await newTask();

		const result = await run('set-assignee', id, '--', '--odd');

		expect(json(result).assignee).toBe('--odd');
	});

	it('needs a name and refuses an unknown flag', async () => {
		const id = await newTask();

		expect((await run('set-assignee', id)).output).toContain('Usage: task set-assignee <id> <name...>');
		const bad = await run('set-assignee', id, 'bob', '--as', 'x');
		expect(bad.exitCode).toBe(1);
		expect(bad.output).toContain('unknown flag: --as');
	});

	it('unset-assignee removes the assignee', async () => {
		const id = await newTask();
		await run('set-assignee', id, 'bob');

		const result = await run('unset-assignee', id);

		expect(result.exitCode, result.output).toBe(0);
		expect(json(result)).not.toHaveProperty('assignee');
	});
});

describe('task set-assignee --expected', () => {
	it('assigns only when the stored assignee matches (--expected-none, --expected <name>)', async () => {
		const id = await newTask();

		expect((await run('set-assignee', id, 'w1', '--expected-none')).exitCode).toBe(0);
		const refused = await run('set-assignee', id, 'w2', '--expected-none');
		expect(refused.exitCode).not.toBe(0);
		expect(refused.output).toContain('is assigned to "w1", not to nobody');
		expect(refused.output).toContain('--expected');
		expect(json(await run('show', id)).assignee).toBe('w1');

		expect((await run('set-assignee', id, 'w2', '--expected', 'w1')).exitCode).toBe(0);
		expect(json(await run('show', id)).assignee).toBe('w2');
	});

	it.each([
		[['--expected'], '--expected requires a value'],
		[['--expected', 'a', '--expected-none'], 'cannot be combined'],
	])('refuses %j', async (flags, message) => {
		const id = await newTask();
		const result = await run('set-assignee', id, 'w', ...flags);
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toContain(message);
		expect(json(await run('show', id))).not.toHaveProperty('assignee');
	});
});

describe('task set-assignee --lease', () => {
	const lease = (id: string, name: string, ...more: string[]) => run('set-assignee', id, name, '--lease', '30m', ...more);

	it('a lease exists only with --lease, whatever the environment says about the caller', async () => {
		const id = await newTask();
		vi.stubEnv('CLAUDECODE', '1');
		vi.stubEnv('TASK_WORKER', 'worker-7');

		expect(json(await run('set-assignee', id, 'bob'))).not.toHaveProperty('claimUntil');
		const held = json(await lease(id, 'bob'));

		expect(held).toMatchObject({ assignee: 'bob', outcome: 'claimed' });
		expect(held).not.toHaveProperty('revision');
		expect(Date.parse(held.claimUntil) - Date.now()).toBeGreaterThan(29 * 60_000);
		expect(held.holder.host).toBe(os.hostname());
		expect(held.holder).not.toHaveProperty('pid');
	});

	it('the same name renews; a set without --lease ends the lease', async () => {
		const id = await newTask();
		await lease(id, 'w1');

		const renewed = json(await run('set-assignee', id, 'w1', '--lease', '1d'));

		expect(renewed.outcome).toBe('renewed');
		expect(Date.parse(renewed.claimUntil) - Date.now()).toBeGreaterThan(23 * 3600_000);
		expect(json(await run('set-assignee', id, 'w1'))).not.toHaveProperty('claimUntil');
	});

	it.each([[[] as string[]], [['--lease', '30m']]])(
		'a live lease of another name is refused, then overridden by --force or --expected (%j)',
		async flags => {
			const id = await newTask();
			await lease(id, 'w1');

			const refused = await run('set-assignee', id, 'w2', ...flags, '--json');

			expect(refused.exitCode).toBe(1);
			expect(json(refused).error).toContain('held by "w1"');
			expect(json(refused).hint).toContain('--force');
			expect((await run('set-assignee', id, 'w2', ...flags, '--force')).exitCode).toBe(0);
			await lease(id, 'w1', '--force');
			expect((await run('set-assignee', id, 'w2', ...flags, '--expected', 'w1')).exitCode).toBe(0);
			expect(json(await run('show', id)).assignee).toBe('w2');
		}
	);

	it('an expired lease keeps the assignee visible and needs no --force', async () => {
		const id = await newTask();
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-11-14T10:00:00.000Z'));
		await run('set-assignee', id, 'w1', '--lease', '1m');
		vi.setSystemTime(new Date('2026-11-14T10:05:00.000Z'));

		expect(json(await run('show', id))).toMatchObject({ assignee: 'w1', leaseExpired: true });
		const taken = json(await lease(id, 'w2'));

		expect(taken).toMatchObject({ outcome: 'takeover', previousAssignee: 'w1', claimUntil: '2026-11-14T10:35:00.000Z' });
	});

	it.each(['30', '30s', '1.5h', 'h', '30 m', '0m', '8d', '1w', ''])('rejects the lease %j with the grammar', async value => {
		const id = await newTask();

		const result = await run('set-assignee', id, 'bob', '--lease', value);

		expect(result.exitCode).toBe(1);
		expect(result.output).toMatch(/30m, 2h, 1d|<n>m|m, h or d/);
		expect(json(await run('show', id))).not.toHaveProperty('assignee');
	});

	it.each([
		[['--lease'], '--lease requires a value'],
		[['--lease', '--force'], '--lease requires a value'],
		[['--lease', '1h', '--lease', '2h'], '--lease is given twice'],
		[['--holder-pid', '5'], 'go with --lease'],
		[['--lease', '1h', '--holder-pid', '0'], '--holder-pid'],
		[['--renew'], 'unknown flag: --renew'],
	])('refuses %j, writing nothing', async (flags, message) => {
		const id = await newTask();

		const result = await run('set-assignee', id, 'bob', ...flags);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain(message);
		expect(json(await run('show', id))).not.toHaveProperty('assignee');
	});

	it('a holder process that is gone on this host frees the live lease, said on stderr and in the JSON', async () => {
		const id = await newTask();
		const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
		await lease(id, 'w1', '--holder-pid', '2000000000');

		const taken = await lease(id, 'w2', '--holder-pid', String(process.pid), '--holder-session', 'sess-1');
		const said = stderr.mock.calls.map(call => String(call[0])).join('');
		stderr.mockRestore();

		expect(json(taken)).toMatchObject({ outcome: 'takeover', previousAssignee: 'w1' });
		expect(json(taken).takeoverReason).toContain('2000000000');
		expect(json(taken).holder).toMatchObject({ pid: process.pid, sessionId: 'sess-1' });
		expect(said).toContain(`took ${id} over`);
	});
});

describe('task unset-assignee over a lease', () => {
	it('needs --expected <holder> or --force; with --expected on nobody it is refused', async () => {
		const id = await newTask();
		expect((await run('unset-assignee', id, '--expected', 'w1')).output).toContain('not assigned');
		await run('set-assignee', id, 'w1', '--lease', '30m');

		expect((await run('unset-assignee', id)).output).toContain('held by "w1"');
		expect((await run('unset-assignee', id, '--expected', 'w2')).output).toContain('assigned to "w1", not to "w2"');
		const released = json(await run('unset-assignee', id, '--expected', 'w1'));
		expect(released).not.toHaveProperty('assignee');
		expect(released).not.toHaveProperty('claimUntil');

		await run('set-assignee', id, 'w1', '--lease', '30m');
		expect((await run('unset-assignee', id, '--force')).exitCode).toBe(0);
		expect(json(await run('show', id))).not.toHaveProperty('assignee');
	});
});

describe('task show carries the fields', () => {
	it('priority, assignee, claimUntil and leaseExpired appear only when set', async () => {
		const id = await newTask();
		const plain = json(await run('show', id));
		for (const key of ['priority', 'assignee', 'claimUntil', 'leaseExpired']) {
			expect(plain).not.toHaveProperty(key);
		}
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-11-14T10:00:00.000Z'));
		await run('set-priority', id, 'urgent');
		await run('set-assignee', id, 'w1', '--lease', '10m');

		const live = json(await run('show', id));
		vi.setSystemTime(new Date('2026-11-14T10:10:01.000Z'));
		const over = json(await run('show', id));

		expect(live).toMatchObject({
			priority: 'urgent',
			assignee: 'w1',
			claimUntil: '2026-11-14T10:10:00.000Z',
			leaseExpired: false,
		});
		expect(over.leaseExpired).toBe(true);
	});

	it('an assignee without a lease has no leaseExpired', async () => {
		const id = await newTask();
		await run('set-assignee', id, 'bob');

		const shown = json(await run('show', id));

		expect(shown.assignee).toBe('bob');
		expect(shown).not.toHaveProperty('leaseExpired');
	});
});

describe('help', () => {
	it('documents the commands, the lease grammar, TASK_WORKER and the events', () => {
		const help = taskHelp();

		for (const text of [
			'task set-priority <id> <priority>',
			'task unset-priority <id>',
			'task set-assignee <id> <name...>',
			'task unset-assignee <id>',
			'--lease',
			'--holder-pid',
			'TASK_WORKER',
			'onTaskPriorityChanged',
			'onTaskAssigneeChanged',
		]) {
			expect(help, text).toContain(text);
		}
		expect(help).not.toContain('task claim');
	});

	it('the unknown-command hint lists the commands', async () => {
		const result = await run('bogus');

		for (const word of ['set-priority', 'unset-priority', 'set-assignee', 'unset-assignee', 'next']) {
			expect(result.output, word).toContain(word);
		}
		expect(result.output).not.toContain('claim');
	});
});
