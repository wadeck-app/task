// The commands of a distributed project end to end: the real wrapper sends each write to a fake network that runs the real actor.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBuiltinRegistry, ownConfigFile } from '@wadeck-app/task-service';
import type { DistributionClient, EventSink, TaskEvent } from '@wadeck-app/task-service';
import type { CheckLine } from '@wadeck-app/task-service';
import { DistributionUnavailableError, WriteOutcomeUnknownError } from '@wadeck-app/task-core';

import { runTaskCommand } from '../../TaskIndex.js';
import { OPTED_IN } from '../../actor/actor.testkit.js';
import { runActor } from '../../actor/runActor.js';
import { type RegisteredTestProject, registerTestProject } from '../../tests/testHelpers.js';

let tmpDir: string;
let project: RegisteredTestProject;
let stderr: string[];
let published: TaskEvent[];
let outcome: 'apply' | 'unreachable' | 'lost' | 'unsupported';
const UNSUPPORTED = 'these machines are not known to support attachments: mac-m2';
const UNSUPPORTED_FIX = 'run machine cli update on mac-m2, or machine wake mac-m2';
let warnings: string[];
let others: { machine: string; state: string }[];
let sent: string[];
let queues: CheckLine[];

const network: DistributionClient = {
	check: () => [],
	queueWarnings: () => Promise.resolve(queues),
	async submit(message, { wait, onSubmitted, onWarning }) {
		sent.push(message.command);
		const id = `message-${String(sent.length).padStart(4, '0')}`;
		onSubmitted?.(id);
		for (const warning of warnings) onWarning?.(warning);
		if (!wait) return { kind: 'submitted', id };
		// What the client throws for the refusal `attachments-unsupported` (product.test.ts).
		if (outcome === 'unsupported') throw new DistributionUnavailableError(UNSUPPORTED, UNSUPPORTED_FIX);
		if (outcome === 'lost') throw new WriteOutcomeUnknownError(id, 'the daemon stopped', 'read the result');
		if (outcome === 'unreachable') {
			return { kind: 'answered', id, complete: true, machines: [{ machine: 'alpha', state: 'unreachable' }] };
		}
		const input = new PassThrough();
		const written: string[] = [];
		const line = {
			v: 1,
			id,
			index: sent.length,
			actor: 'task',
			...message,
			at: 1_800_000_000,
			author: 'alpha',
			attempt: 1,
			redelivery: false,
			catchup: false,
		};
		input.end(`${JSON.stringify(line)}\n`);
		const sink: EventSink = {
			deliver: event => {
				published.push(event);
				return Promise.resolve({ delivered: true });
			},
		};
		await runActor({
			input,
			write: answer => {
				written.push(answer);
				return Promise.resolve();
			},
			log: () => undefined,
			env: process.env,
			configDir: path.join(tmpDir, 'actor'),
			createSink: () => sink,
		});
		const done = JSON.parse(written[1]!) as { result: string; reason: string };
		return {
			kind: 'answered',
			id,
			complete: true,
			machines: [{ machine: 'alpha', state: done.result, reason: done.reason }, ...others],
		};
	},
};

beforeEach(async () => {
	tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-storage-cmd-'));
	project = await registerTestProject(path.join(tmpDir, 'shop'));
	fs.appendFileSync(ownConfigFile(project.storage), OPTED_IN);
	stderr = [];
	published = [];
	sent = [];
	others = [];
	queues = [];
	outcome = 'apply';
	warnings = [];
	vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
		stderr.push(String(chunk));
		return true;
	});
});

afterEach(() => {
	fs.rmSync(tmpDir, { recursive: true, force: true });
});

const run = (...args: string[]) =>
	runTaskCommand(args, project.dir, { registry: createBuiltinRegistry({ distributionClient: network }) });
const json = (output: string): Record<string, unknown> => JSON.parse(output) as Record<string, unknown>;

/** The command that defines the actor, with the absolute paths of this node and of the actor bundle. */
function expectActorCommands(text: string): void {
	const command = /machine actor set task -- "([^"]+)" "([^"]+)"/.exec(text);
	expect(command, text).not.toBeNull();
	expect(command![1]).toBe(process.execPath);
	expect(path.isAbsolute(command![2]!)).toBe(true);
	expect(path.basename(command![2]!)).toBe('task-actor.cjs');
}

describe('a distributed project', () => {
	it.each([
		['attach', (id: string, file: string) => ['attach', id, file]],
		['new --attach', (_id: string, file: string) => ['new', 'with a file', '--attach', file]],
		['comment --attach', (id: string, file: string) => ['comment', id, 'see', '--attach', file]],
	])('%s while a machine does not support files: its text, exit 1, nothing written', async (_label, args) => {
		const id = json((await run('new', 'first')).output)['id'] as string;
		const file = path.join(tmpDir, 'shot.png');
		fs.writeFileSync(file, 'png');
		const data = (): string[] =>
			(fs.readdirSync(project.storage.dataDir, { recursive: true }) as string[])
				.filter(name => fs.statSync(path.join(project.storage.dataDir, name)).isFile())
				.sort()
				.map(name => `${name}: ${fs.readFileSync(path.join(project.storage.dataDir, name), 'utf8')}`);
		const before = data();
		outcome = 'unsupported';
		const result = await run(...args(id, file));
		expect(result.exitCode).toBe(1);
		const said = result.output + stderr.join('');
		expect(said).toContain(UNSUPPORTED);
		expect(said).toContain(UNSUPPORTED_FIX);
		expect(data()).toEqual(before);
	});

	it('new and set-status: applied, deferredOn always there, events published by the actor only', async () => {
		const created = await run('new', 'first');
		expect(created.exitCode).toBe(0);
		expect(json(created.output)).toMatchObject({ title: 'first', state: 'applied', deferredOn: [] });
		others = [{ machine: 'beta', state: 'pending-delivered-on-wake' }];
		const done = await run('set-status', json(created.output)['id'] as string, 'done');
		expect(json(done.output)).toMatchObject({ status: 'done', deferredOn: ['beta'] });
		expect(stderr.join('')).toContain('applied on 1 machine; beta apply on wake');
		expect(published.map(e => e.name)).toEqual(['onTaskCreated', 'onStatusChange']);
	});

	it('a command answering plain text succeeds too, its answer unchanged', async () => {
		const id = json((await run('new', 'commented')).output)['id'] as string;
		const commented = await run('comment', id, 'a note');
		expect(commented.output).toContain(`added to task ${id}`);
		expect(commented.exitCode).toBe(0);
		expect(stderr.join('')).toContain('applied on 1 machine');
	});

	it('--no-wait: SUBMITTED, not applied, with the id and exit code 3', async () => {
		const result = await run('new', 'later', '--no-wait', '--json');
		expect(result.exitCode).toBe(3);
		expect(json(result.output)).toMatchObject({ state: 'submitted', operationId: 'message-0001' });
		expect(result.output).toContain('SUBMITTED, not applied');
		expect(json((await run('list', '--json')).output)).toEqual([]);
	});

	it.each([
		['a waited write', ['new', 'x'], 0],
		['--no-wait', ['new', 'x', '--no-wait', '--json'], 3],
		['config sync', ['config', 'sync'], 0],
	] as const)(
		'%s: each warning of the delivering layer once on stderr, same exit code',
		async (_name, args, code) => {
			warnings = ['beta would not allow this message yet: run machine batch-allow'];
			const result = await run(...args);
			expect(result.exitCode).toBe(code);
			expect(stderr.join('').split(`warning: ${warnings[0]}\n`)).toHaveLength(2);
			expect(result.output).not.toContain('would not allow');
		}
	);

	it('--no-wait on a command that sends nothing says it had no effect', async () => {
		expect((await run('list', '--no-wait')).exitCode).toBe(0);
		expect(stderr.join('')).toContain('--no-wait had no effect');
	});

	it.each([
		['unreachable', 'unknown'],
		['lost', 'unknown'],
	] as const)('%s: non-zero, %s, no event, the id printed', async (mode, state) => {
		outcome = mode;
		const result = await run('new', 'maybe', '--json');
		expect(result.exitCode).toBe(1);
		expect(json(result.output)).toMatchObject({ state, operationId: 'message-0001' });
		expect(published).toEqual([]);
		expect(stderr.join('')).toContain('message-0001');
	});

	it('config sync sends the message and the actor answers', async () => {
		const result = await run('config', 'sync');
		expect(result.exitCode).toBe(0);
		expect(json(result.output)).toMatchObject({ synced: ['statuses'], state: 'applied' });
		expect(sent[0]).toMatch(/^task syncConfig -v 1 -c [0-9a-f]{12} -p shop/);
		expect(stderr.join('')).toContain('alpha: config already in sync');
	});

	it('config sync elsewhere says it is unsupported; an unknown config subcommand names the valid one', async () => {
		const other = await registerTestProject(path.join(tmpDir, 'plain'));
		const result = await runTaskCommand(['config', 'sync'], other.dir);
		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('allowlist-distribute');
		expect((await run('config', 'push')).output).toContain('task config sync');
		const refused = await runTaskCommand(['new', 'x', '--no-wait'], other.dir);
		expect(refused.exitCode).toBe(1);
		expect(refused.output).toContain('--no-wait applies only');
	});

	it.each([[['list', '--all-projects']], [['projects', 'summary']]])(
		'%j prints the pending and blocked write warnings under the project name',
		async args => {
			queues = [{ name: 'queue', status: 'warn', text: 'the queue is BLOCKED on op-7', fix: 'Retry it.' }];
			await run('new', 'first');
			fs.writeFileSync(
				path.join(project.storage.dataDir, 'distribution-state.json'),
				JSON.stringify({
					divergences: [{ operationId: 'op-3', operation: 'createTask', at: 'x', reason: 'no' }],
				})
			);
			stderr.length = 0;

			const result = await run(...args);

			expect(result.exitCode).toBe(0);
			expect(stderr.join('')).toContain(`warning: ${project.name}: the queue is BLOCKED on op-7. Retry it.`);
			expect(stderr.join('')).toContain(`warning: ${project.name}: 1 message(s) were refused on this machine`);
		}
	);

	it('a stopped actor queue is warned by the commands of the project, on stderr', async () => {
		queues = [{ name: 'queue', status: 'warn', text: 'the queue is BLOCKED on op-7', fix: 'Retry it.' }];
		const result = await run('list', '--json');
		expect(json(result.output)).toEqual([]);
		expect(stderr.join('')).toContain('warning: the queue is BLOCKED on op-7. Retry it.');
	});

	it('task storage manifest prints the allow patterns, needing no project', async () => {
		const result = await runTaskCommand(['storage', 'manifest'], tmpDir);
		expect(result.exitCode).toBe(0);
		const manifest = json(result.output) as { v: number; entries: { actor: string }[] };
		expect(manifest.v).toBe(1);
		expect(manifest.entries.every(e => e.actor === 'task')).toBe(true);
		expectActorCommands(stderr.join(''));
	});

	it('task storage check says how to define the actor', async () => {
		const result = await run('storage', 'check', '--json');
		const { lines } = json(result.output) as { lines: { name: string; text: string; fix?: string }[] };
		const actor = lines.find(line => line.name === 'actor')!;
		expectActorCommands(`${actor.text}\n${actor.fix ?? ''}`);
	});
});
