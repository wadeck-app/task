import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfigDir } from '@wadeck-app/shared-cli';
import { getTaskLogDir } from '@wadeck-app/task-service';
import { runTaskCommand } from '../../TaskIndex.js';
import type { CommandResult } from '../../cli/io/output.js';
import { registerTestProject } from '../../tests/testHelpers.js';
import { describeNoTask } from './NextCommand.js';

// task list --status/--assignee/--unassigned/--available/--priority/--order/--limit/--fresh and task next.

let root: string;
let dir: string;
let dataDir: string;

beforeEach(async () => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-list-cmd-'));
	dir = path.join(root, 'work');
	dataDir = (await registerTestProject(dir)).storage.dataDir;
	vi.stubEnv('TASK_WORKER', '');
	// The agent shell running these tests has a session id: without this the worker name would be guessed.
	vi.stubEnv('CLAUDE_CODE_SESSION_ID', '');
});

afterEach(() => {
	vi.unstubAllEnvs();
	fs.rmSync(root, { recursive: true, force: true });
});

const run = (...args: string[]): Promise<CommandResult> => runTaskCommand(args, dir);
const json = <T = any>(result: CommandResult): T => JSON.parse(result.output) as T;

async function newTask(title: string, priority?: string): Promise<string> {
	const created = await run('new', title);
	expect(created.exitCode, created.output).toBe(0);
	const id = json<{ id: string }>(created).id;
	if (priority !== undefined) expect((await run('set-priority', id, priority)).exitCode).toBe(0);
	return id;
}

describe('task list with filters', () => {
	it('the plain list keeps its rows: no priority key, no lease facts; statusSince (when it entered its status, D23) and updatedAt (last change) are the new facts', async () => {
		await newTask('a');
		const rows = json<Array<Record<string, unknown>>>(await run('list'));

		expect(Object.keys(rows[0]!).sort()).toEqual(['createdAt', 'id', 'labels', 'status', 'statusSince', 'taskKey', 'title', 'updatedAt']);
	});

	it('--available --order priority-then-oldest --limit prints ordered rows with the effective priority', async () => {
		const low = await newTask('low', 'low');
		const urgent = await newTask('urgent', 'urgent');
		const plain = await newTask('plain');

		const all = json<Array<{ id: string; priority: string }>>(
			await run('list', '--available', '--order', 'priority-then-oldest')
		);
		const top = json<Array<{ id: string }>>(await run('list', '--order', 'priority-then-oldest', '--limit', '2'));

		expect(all.map(row => [row.id, row.priority])).toEqual([
			[urgent, 'urgent'],
			[plain, 'medium'],
			[low, 'low'],
		]);
		expect(top.map(row => row.id)).toEqual([urgent, plain]);
	});

	it('--status and --priority take comma lists; --assignee and --unassigned select by holder', async () => {
		const a = await newTask('a', 'high');
		const b = await newTask('b', 'low');
		await run('set-status', b, 'in-progress');
		await run('set-assignee', a, 'alice');

		const ids = async (...args: string[]) => json<Array<{ id: string }>>(await run('list', ...args)).map(r => r.id);

		expect(await ids('--status', 'in-progress,done')).toEqual([b]);
		expect(await ids('--priority', 'high,low')).toEqual([a, b].sort((x, y) => (x === a ? -1 : y === a ? 1 : 0)));
		expect(await ids('--assignee', 'alice')).toEqual([a]);
		// Assigned without a lease: offered to alice only.
		expect(await ids('--available')).toEqual([b]);
		expect((await ids('--available', '--as', 'alice')).sort()).toEqual([a, b].sort());
		await run('set-assignee', a, 'w1', '--lease', '30m');
		expect(await ids('--available', '--as', 'w1')).toEqual([b]);
		expect(await ids('--unassigned')).toEqual([b]);
		const held = json<Array<{ claimUntil: string; leaseExpired: boolean }>>(await run('list', '--assignee', 'w1'));
		expect(held[0]).toMatchObject({ leaseExpired: false });
		expect(typeof held[0]!.claimUntil).toBe('string');
	});

	it('works with --parent and --all, and --fresh changes nothing on a local project', async () => {
		const parent = await newTask('parent');
		const child = json<{ id: string }>(await run('new', 'child', '--parent', parent)).id;
		await run('set-status', child, 'done');

		expect(json<unknown[]>(await run('list', '--parent', parent, '--unassigned'))).toHaveLength(0);
		expect(json<unknown[]>(await run('list', '--parent', parent, '--unassigned', '--all'))).toHaveLength(1);
		expect(json(await run('list', '--fresh'))).toEqual(json(await run('list')));
	});

	it('rejects a missing value, a value starting with "-" and an empty list entry, in text and JSON', async () => {
		for (const [args, text] of [
			[['list', '--status'], '--status requires a value'],
			[['list', '--assignee', '--unassigned'], '--assignee requires a value, found "--unassigned"'],
			[['list', '--order', '-x'], '--order requires a value'],
			[['list', '--priority', 'a,,b'], 'empty entry'],
			[['list', '--limit', '0'], '--limit "0" is not a whole number from 1 to 1000'],
			[['list', '--limit', '--fresh'], '--limit requires a value'],
			[['list', '--limit', '1001'], '--limit "1001" is not a whole number from 1 to 1000'],
			[['list', '--limit', 'ten'], 'is not a whole number'],
			[['list', '--assignee', ' '], 'blank'],
		] as const) {
			const result = await run(...args);
			expect(result.exitCode, args.join(' ')).toBe(1);
			expect(result.output, args.join(' ')).toContain(text);
			expect(json(await run(...args, '--json'))).toHaveProperty('error');
		}
	});

	it('names the valid statuses, priorities and orders, and the contradicting pair', async () => {
		await newTask('a');
		const status = await run('list', '--status', 'doing');
		const priority = await run('list', '--priority', 'critical');
		const order = await run('list', '--order', 'newest');
		const pair = await run('list', '--unassigned', '--available');

		expect(status.exitCode).toBe(1);
		expect(status.output).toContain('Valid statuses: backlog, in-progress, done');
		expect(priority.output).toContain('urgent, high, medium, low');
		expect(order.exitCode).toBe(1);
		expect(order.output).toContain('priority-then-oldest (plugins.ordering.default)');
		expect(pair.exitCode).toBe(1);
		expect(pair.output).toContain('unassigned and available cannot be combined');
	});

	it('refuses the new flags with --tree and --follow, naming the flag', async () => {
		for (const flag of [['--status', 'done'], ['--unassigned'], ['--limit', '3'], ['--fresh']]) {
			const tree = await run('list', '--tree', ...flag);
			expect(tree.exitCode).toBe(1);
			expect(tree.output).toContain(`${flag[0]} cannot be combined with --tree`);
		}
		const follow = await run('list', '--follow', '--order', 'priority-then-oldest');
		expect(follow.exitCode).toBe(1);
		expect(follow.output).toContain('--order cannot be combined with --follow');
	});

	it('refuses the new flags with --all-projects in the shape of the existing conflicts', async () => {
		for (const flag of [
			['--status', 'done'],
			['--assignee', 'w1'],
			['--available'],
			['--order', 'x'],
			['--fresh'],
		]) {
			const result = await run('list', '--all-projects', ...flag);
			expect(result.exitCode, flag.join(' ')).toBe(1);
			expect(result.output).toContain(`--all-projects cannot be combined with ${flag[0]}: `);
		}
	});
});

describe('task next', () => {
	it('claims the most urgent task and prints what claim prints', async () => {
		await newTask('low', 'low');
		const urgent = await newTask('urgent', 'urgent');

		const text = await run('next', '--as', 'w1', '--lease', '5m');

		expect(text.exitCode, text.output).toBe(0);
		expect(text.output).toMatch(new RegExp(`^claimed ${urgent} as w1 until \\S+Z \\(5m\\)$`));
		const next = json(await run('next', '--as', 'w2', '--json'));
		expect(next).toMatchObject({ outcome: 'claimed', assignee: 'w2' });
		expect(next.taskId).not.toBe(urgent);
		expect(typeof next.revision).toBe('string');
	});

	it('TASK_WORKER stands in for --as; --status and --priority narrow the candidates', async () => {
		await newTask('a', 'high');
		const wanted = await newTask('b', 'low');
		vi.stubEnv('TASK_WORKER', 'env-worker');

		const result = json(await run('next', '--priority', 'low', '--json'));

		expect(result).toMatchObject({ taskId: wanted, assignee: 'env-worker' });
	});

	it('answers "no available task" with exit 0, and {"task": null} with --json', async () => {
		const id = await newTask('only');
		await run('set-assignee', id, 'w9', '--lease', '30m');

		const text = await run('next', '--as', 'w1');
		const asJson = await run('next', '--as', 'w1', '--json');

		expect(text).toEqual({ exitCode: 0, output: 'no available task' });
		expect(asJson.exitCode).toBe(0);
		expect(json(asJson)).toEqual({ task: null, lost: 0, skippedBlocked: 0 });
	});

	it('never offers a terminal task, and refuses a closed status in --status naming the open ones', async () => {
		const id = await newTask('finished');
		await run('set-status', id, 'done');

		expect((await run('next', '--as', 'w1')).output).toBe('no available task');
		for (const args of [
			['next', '--as', 'w1', '--status', 'done'],
			['next', '--as', 'w1', '--status', 'backlog,done'],
			['list', '--available', '--status', 'done'],
			['list', '--actionable', '--status', 'backlog,done'],
			['list', '--open', '--status', 'done'],
		]) {
			const refused = await run(...args);
			expect(refused.exitCode, args.join(' ')).toBe(1);
			expect(refused.output, args.join(' ')).toContain('"done" is a closed status');
			expect(refused.output, args.join(' ')).toContain('Valid statuses here: backlog, in-progress');
			expect(json(await run(...args, '--json'))).toHaveProperty('error');
		}
	});

	it('refuses --available with --all, which would offer closed tasks', async () => {
		const result = await run('list', '--available', '--all');

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('--available cannot be combined with --all');
	});

	it('needs a worker name, and rejects bad flags and values', async () => {
		for (const [args, text] of [
			[['next'], 'who is claiming?'],
			[['next', '--as'], '--as requires a value'],
			[['next', '--as', '--fresh'], '--as requires a value'],
			[['next', '--as', 'w1', '--lease', '5'], 'is not a duration'],
			[['next', '--as', 'w1', '--lease'], '--lease requires a value'],
			[['next', '--as', 'w1', '--unassigned'], 'unknown flag: --unassigned'],
			[['next', '--as', 'w1', 'extra'], 'unexpected argument: extra'],
			[['next', '--as', 'w1', '--order', 'newest'], 'unknown ordering plugin "newest"'],
			[['next', '--as', 'w1', '--status', 'doing'], 'unknown status "doing"'],
		] as const) {
			const result = await run(...args);
			expect(result.exitCode, args.join(' ')).toBe(1);
			expect(result.output, args.join(' ')).toContain(text);
		}
	});

	describe('priority at creation', () => {
		it('new --priority stores a valid priority; a refused value or a missing value creates nothing', async () => {
			const bad = await run('new', 'ranked', '--priority', 'critical');
			expect(bad.exitCode).toBe(1);
			expect(bad.output).toContain('urgent, high, medium, low');
			const missing = await run('new', 'ranked', '--priority');
			expect(missing.exitCode).toBe(1);
			expect(missing.output).toContain('--priority requires');
			expect(json<unknown[]>(await run('list'))).toEqual([]);

			const created = await run('new', 'ranked', '--priority', 'high');
			expect(created.exitCode, created.output).toBe(0);
			expect(json<{ priority: string }>(created).priority).toBe('high');
		});
	});

	describe('not-before date', () => {
		const FUTURE = '2999-01-01T00:00:00Z';

		it('new --not-before stores the normalised date; a bad date creates nothing', async () => {
			const bad = await run('new', 'dated', '--not-before', 'tomorrow');
			expect(bad.exitCode).toBe(1);
			expect(bad.output).toContain('is not a date with a time zone');
			expect(json<unknown[]>(await run('list'))).toEqual([]);

			const created = await run('new', 'dated', '--not-before', FUTURE);
			expect(created.exitCode, created.output).toBe(0);
			expect(json<{ meta: Record<string, string> }>(created).meta['notBefore']).toBe('2999-01-01T00:00:00.000Z');
		});

		it('next and --actionable skip a dated task, --open shows it with its date, unset-not-before frees it', async () => {
			const dated = (json<{ id: string }>(await run('new', 'dated', '--not-before', FUTURE))).id;

			const none = await run('next', '--as', 'w1', '--json');
			expect(json(none)).toEqual({ task: null, lost: 0, skippedBlocked: 0, skippedNotBefore: 1 });
			expect((await run('next', '--as', 'w1')).output).toContain('1 task(s) not workable before their not-before date');
			expect(json<unknown[]>(await run('list', '--actionable'))).toEqual([]);
			expect(json<Array<{ id: string; notBefore: string }>>(await run('list', '--open'))).toMatchObject([
				{ id: dated, notBefore: '2999-01-01T00:00:00.000Z' },
			]);

			expect((await run('unset-not-before', dated)).exitCode).toBe(0);
			expect(json<{ task: { id: string } }>(await run('next', '--as', 'w1', '--json')).task.id).toBe(dated);
		});

		it('set-not-before and set-meta notBefore validate the date', async () => {
			const id = await newTask('later');
			expect((await run('set-not-before', id, 'soon')).exitCode).toBe(1);
			expect((await run('set-meta', id, 'notBefore', '2999-01-01')).exitCode).toBe(1);
			expect((await run('set-not-before', id, FUTURE)).exitCode).toBe(0);
			expect((await run('next', '--as', 'w1')).output).toContain('no available task');
			expect((await run('set-not-before', id)).exitCode).toBe(1);
		});
	});

	describe('worker name guessed from the agent session', () => {
		// The messages of the task log (shared by the tests of this file: each test reads only what it added).
		const logMessages = (): string[] => {
			const logDir = getTaskLogDir(ConfigDir.get('task'));
			if (!fs.existsSync(logDir)) return [];
			return fs
				.readdirSync(logDir)
				.flatMap(file => fs.readFileSync(path.join(logDir, file), 'utf8').split('\n'))
				.filter(line => line !== '')
				.map(line => (JSON.parse(line) as { msg: string }).msg);
		};

		it('claims as session:<id>, records the session as holder, and says so in the task log only', async () => {
			vi.stubEnv('CLAUDE_CODE_SESSION_ID', 'abc-123');
			const before = logMessages().length;
			const id = await newTask('guess me');
			const result = await run('next', '--json');

			expect(result.exitCode, result.output).toBe(0);
			expect(json<{ task: { id: string; assignee: string } }>(result).task).toMatchObject({ id, assignee: 'session:abc-123' });
			expect(result.output).not.toContain('guessed');
			expect(logMessages().slice(before)).toContain(
				'worker name guessed: "session:abc-123" from the CLAUDE_CODE_SESSION_ID environment variable (neither --as nor TASK_WORKER was given)'
			);
			const shown = json<{ claim?: { holder?: { sessionId?: string } } }>(await run('show', id, '--json'));
			expect(JSON.stringify(shown)).toContain('abc-123');
		});

		it('list --actionable and --available without --as act as the same session name as next', async () => {
			vi.stubEnv('CLAUDE_CODE_SESSION_ID', 'abc-123');
			const held = await newTask('held by this session');
			const assigned = await newTask('assigned to this session');
			expect((await run('set-assignee', held, 'session:abc-123', '--lease', '30m')).exitCode).toBe(0);
			expect((await run('set-assignee', assigned, 'session:abc-123')).exitCode).toBe(0);
			const ids = async (...args: string[]) => json<Array<{ id: string }>>(await run(...args)).map(row => row.id).sort();

			expect(await ids('list', '--actionable')).toEqual([held, assigned].sort());
			// --available never holds a live lease, the caller's included.
			expect(await ids('list', '--available')).toEqual([assigned]);
			vi.stubEnv('TASK_WORKER', 'w2');
			expect(await ids('list', '--actionable')).toEqual([]);
		});

		it('--as and TASK_WORKER win and log nothing about a guess', async () => {
			vi.stubEnv('CLAUDE_CODE_SESSION_ID', 'abc-123');
			const before = logMessages().length;
			await newTask('explicit');
			const asFlag = await run('next', '--as', 'w1', '--json');
			expect(json<{ task: { assignee: string } }>(asFlag).task.assignee).toBe('w1');
			await newTask('env');
			vi.stubEnv('TASK_WORKER', 'w2');
			const fromEnv = await run('next', '--json');
			expect(json<{ task: { assignee: string } }>(fromEnv).task.assignee).toBe('w2');
			expect(logMessages().slice(before).filter(msg => msg.includes('guessed'))).toEqual([]);
		});

		it('keeps an explicit --holder-session', async () => {
			vi.stubEnv('CLAUDE_CODE_SESSION_ID', 'abc-123');
			const id = await newTask('holder');
			expect((await run('next', '--holder-session', 'mine')).exitCode).toBe(0);
			const text = JSON.stringify(json(await run('show', id, '--json')));
			expect(text).toContain('mine');
			expect(text).not.toContain('"sessionId":"abc-123"');
		});
	});

	it('is listed in the help and in the valid commands', async () => {
		const help = await run('--help');
		expect(help.output).toContain('task next --as <name>');
		expect(help.output).toContain('task list [--status a,b]');
		expect((await run('nope')).output).toContain('unset-assignee, next, find');
	});

	it('rejects a repeated flag, naming it', async () => {
		for (const [args, flag] of [
			[['list', '--status', 'a', '--status', 'b'], '--status'],
			[['list', '--priority', 'low', '--priority', 'high'], '--priority'],
			[['list', '--order', 'priority-then-oldest', '--order', 'priority-then-oldest'], '--order'],
			[['list', '--assignee', 'a', '--assignee', 'b'], '--assignee'],
			[['list', '--limit', '1', '--limit', '2'], '--limit'],
			[['next', '--as', 'a', '--as', 'b'], '--as'],
			[['next', '--as', 'a', '--lease', '5m', '--lease', '6m'], '--lease'],
			[['next', '--as', 'a', '--status', 'backlog', '--status', 'done'], '--status'],
			[['next', '--as', 'a', '--priority', 'low', '--priority', 'high'], '--priority'],
			[['next', '--as', 'a', '--order', 'x', '--order', 'y'], '--order'],
		] as const) {
			const result = await run(...args);
			expect(result.exitCode, args.join(' ')).toBe(1);
			expect(result.output, args.join(' ')).toContain(`${flag} was given twice`);
		}
		// Boolean flags may repeat.
		expect((await run('list', '--unassigned', '--unassigned', '--fresh', '--fresh')).exitCode).toBe(0);
	});

	describe('a stored lease that is not a date', () => {
		it('adds leaseProblem to the row, warns once per task on stderr, and keeps the task out of --available', async () => {
			const bad = await newTask('bad');
			const free = await newTask('free');
			await run('set-assignee', bad, 'w1', '--lease', '30m');
			const indexFile = path.join(dataDir, 'task-index.json');
			fs.writeFileSync(
				indexFile,
				fs.readFileSync(indexFile, 'utf8').replace(/"claimUntil": "[^"]*"/, '"claimUntil": "soon"')
			);
			const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
			let warnings: string[];
			let result: CommandResult;
			try {
				result = await run('list');
				result = await run('list', '--assignee', 'w1');
				warnings = write.mock.calls.map(call => String(call[0]));
			} finally {
				write.mockRestore();
			}

			expect(json<Array<{ id: string; leaseProblem: string }>>(result).find(row => row.id === bad)!.leaseProblem).toBe(
				'claimUntil soon is not a valid date'
			);
			expect(warnings).toEqual([
				`warning: task ${bad}: claimUntil soon is not a valid date; fix with: task unset-assignee ${bad} --force
`,
			]);
			expect(json<Array<{ id: string }>>(await run('list', '--available')).map(row => row.id)).toEqual([free]);
		});
	});
});

describe('task next and blocked work', () => {
	it('skips a task with an open blocker, reports skippedBlocked, and --include-blocked opts out', async () => {
		const blocker = await newTask('blocker', 'low');
		const blocked = await newTask('blocked', 'urgent');
		expect((await run('link', blocked, 'blockedBy', blocker)).exitCode).toBe(0);

		const skipped = json(await run('next', '--as', 'w1', '--json'));
		expect(skipped).toMatchObject({ taskId: blocker, skippedBlocked: 1 });
		await run('unset-assignee', blocker, '--force');
		const included = json(await run('next', '--as', 'w1', '--include-blocked', '--json'));
		expect(included.taskId).toBe(blocked);
		expect(included.skippedBlocked).toBe(0);
	});

	it('does not confuse a lost race with an empty queue', () => {
		expect(describeNoTask(0, 0, false)).toEqual({ exitCode: 0, output: 'no available task' });
		expect(describeNoTask(2, 0, false).output).toBe(
			'no available task: 2 candidate(s) were claimed by other workers meanwhile, retry'
		);
		expect(JSON.parse(describeNoTask(2, 1, true).output)).toEqual({ task: null, lost: 2, skippedBlocked: 1 });
	});
});

describe('task list --actionable and --open', () => {
	const ids = (result: CommandResult): string[] => json<Array<{ id: string }>>(result).map(row => row.id);

	it('--actionable answers what task next would offer, with assignee and blockedBy, ordered by priority', async () => {
		const low = await newTask('low', 'low');
		const urgent = await newTask('urgent', 'urgent');
		const blocker = await newTask('blocker', 'low');
		const blocked = await newTask('blocked', 'urgent');
		const parked = await newTask('parked', 'urgent');
		const theirs = await newTask('theirs', 'urgent');
		const mine = await newTask('mine', 'high');
		expect((await run('link', blocked, 'blockedBy', blocker)).exitCode).toBe(0);
		expect((await run('add-label', parked, 'waiting')).exitCode).toBe(0);
		await run('set-assignee', theirs, 'w2', '--lease', '30m');
		await run('set-assignee', mine, 'w1', '--lease', '30m');

		const asMe = await run('list', '--actionable', '--as', 'w1');
		const anonymous = await run('list', '--actionable');

		expect(asMe.exitCode, asMe.output).toBe(0);
		expect(ids(asMe)).toEqual([urgent, mine, low, blocker]);
		expect(json<Array<Record<string, unknown>>>(asMe).map(row => [row['id'], row['assignee'], row['blockedBy']])).toEqual([
			[urgent, undefined, []],
			[mine, 'w1', []],
			[low, undefined, []],
			[blocker, undefined, []],
		]);
		expect(ids(anonymous)).toEqual([urgent, low, blocker]);
		// `task next` offers the first of that list
		expect(json<{ task: { id: string } }>(await run('next', '--as', 'w3', '--json')).task.id).toBe(urgent);
	});

	it('TASK_WORKER stands in for --as; --limit counts after the exclusions; an empty project answers [] with exit 0', async () => {
		expect(json(await run('list', '--actionable'))).toEqual([]);
		const blocker = await newTask('blocker');
		const blocked = await newTask('blocked', 'urgent');
		const free = await newTask('free', 'high');
		await run('link', blocked, 'blockedBy', blocker);
		await run('set-assignee', free, 'env-worker', '--lease', '30m');
		vi.stubEnv('TASK_WORKER', 'env-worker');

		const rows = await run('list', '--actionable', '--limit', '2');

		expect(ids(rows)).toEqual([free, blocker]);
	});

	it('--open lists every non-terminal task with who holds it and what blocks it', async () => {
		const blocker = await newTask('blocker');
		const blocked = await newTask('blocked');
		const held = await newTask('held');
		const done = await newTask('done');
		await run('link', blocked, 'blockedBy', blocker);
		await run('set-assignee', held, 'w9', '--lease', '30m');
		await run('set-status', done, 'done');

		const rows = json<Array<{ id: string; assignee?: string; blockedBy: string[] }>>(await run('list', '--open'));
		const byId = new Map(rows.map(row => [row.id, row]));

		expect([...byId.keys()].sort()).toEqual([blocker, blocked, held].sort());
		expect(byId.get(blocked)?.blockedBy).toEqual([blocker]);
		expect(byId.get(held)?.assignee).toBe('w9');
	});

	it.each([
		[['list', '--actionable', '--open'], '--actionable and --open cannot be combined'],
		[['list', '--actionable', '--available'], '--actionable cannot be combined with --available'],
		[['list', '--open', '--assignee', 'w1'], '--open cannot be combined with --assignee'],
		[['list', '--actionable', '--all'], '--actionable cannot be combined with --all'],
		[['list', '--actionable', '--parent', 'x'], '--actionable cannot be combined with --parent'],
		[['list', '--actionable', '--tree'], '--actionable cannot be combined with --tree'],
		[['list', '--actionable', '--follow'], '--actionable cannot be combined with --follow'],
		[['list', '--as', 'w1'], '--as only goes with --actionable or --available'],
		[['list', '--open', '--as', 'w1'], '--as only goes with --actionable or --available'],
		[['list', '--actionable', '--as'], '--as requires a value'],
		[['list', '--actionable', '--as', ' '], '--as requires a name'],
		[['list', '--actionable', '--as', 'a', '--as', 'b'], '--as was given twice'],
	])('refuses %j with a message and the usage', async (args, message) => {
		const result = await run(...args);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain(message);
	});

	it('is documented in the usage and in the help', async () => {
		const bad = await run('list', '--bogus');
		const help = await run('--help');

		expect(bad.output).toContain('--actionable [--as <name>] | --open');
		expect(help.output).toContain('task list --actionable [--as <name>] | --open');
	});

	it('fails with exit 1 and one error line when the folder is in no project', async () => {
		const outside = path.join(root, 'nowhere');
		fs.mkdirSync(outside);

		const result = await runTaskCommand(['list', '--actionable'], outside);

		expect(result.exitCode).toBe(1);
		expect(result.output.trim().split('\n').length).toBeLessThanOrEqual(3);
	});
});

describe('task list --label and the labels of the rows', () => {
	const rows = async (...args: string[]) => {
		const result = await run('list', ...args);
		expect(result.exitCode, result.output).toBe(0);
		return json<Array<{ id: string; labels: string[] }>>(result);
	};

	async function labelled(title: string, ...labels: string[]): Promise<string> {
		const id = await newTask(title);
		for (const label of labels) expect((await run('add-label', id, label)).exitCode).toBe(0);
		return id;
	}

	it('every row has labels; --label takes a comma list (any of them), with --all, --open, --actionable, --limit', async () => {
		const none = await labelled('none');
		const ui = await labelled('ui', 'ui');
		const bug = await labelled('bug', 'bug');

		const all = new Map((await rows()).map(row => [row.id, row.labels]));
		expect([all.get(none), all.get(ui), all.get(bug)]).toEqual([[], ['ui'], ['bug']]);
		expect((await rows('--label', 'ui,bug')).map(row => row.id).sort()).toEqual([ui, bug].sort());
		expect((await rows('--label', 'bug', '--limit', '1')).map(row => row.id)).toEqual([bug]);
		for (const view of ['--open', '--actionable', '--available', '--all']) {
			expect((await rows('--label', 'ui', view)).map(row => row.id), view).toEqual([ui]);
		}
		expect(await rows('--label', 'ui', '--status', 'done')).toEqual([]);
	});

	it('a repeated --label, an empty entry and a missing value are refused', async () => {
		for (const args of [['--label', 'a', '--label', 'b'], ['--label', 'a,,b'], ['--label']]) {
			const result = await run('list', ...args);
			expect(result.exitCode, args.join(' ')).toBe(1);
			expect(result.output).toContain('--label');
		}
	});

	it('--label is refused with --tree and --all-projects', async () => {
		for (const flag of ['--tree', '--all-projects']) {
			const result = await run('list', '--label', 'ui', flag);
			expect(result.exitCode, flag).toBe(1);
			expect(result.output).toContain(flag);
		}
	});
});
