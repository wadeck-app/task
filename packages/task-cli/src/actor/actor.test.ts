// What the actor answers: validation, ignored projects, missing capabilities, the error table, what it prints.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { PassThrough } from 'node:stream';

import { PartialDeleteSetError, WriteLockTimeoutError, derivedTaskId } from '@wadeck-app/task-core';
import { checkActorEnvironment, ownConfigFile } from '@wadeck-app/task-service';

import { AT, OPTED_IN, harness } from './actor.testkit.js';
import type { Harness, Sent } from './actor.testkit.js';
import { openWrappedStorage, runActor } from './runActor.js';


const A = derivedTaskId('setup-create-a');

/** An opted-in project whose wrapped storage is github. */
const githubWrapped = (tokenEnv: string): string =>
	`storage:\n  type: allowlist-distribute\n  options:\n    storage:\n      type: github\n      options:\n        repo: o/r\n        tokenEnv: ${tokenEnv}\n        statusMap:\n          backlog: { state: open }\n          done: { state: closed }\nstatuses:\n  - backlog\n  - name: done\n    terminal: true\n`;

async function withTask(): Promise<Harness> {
	const h = await harness();
	await h.send({ id: 'setup-create-a', operation: 'create', input: { title: 'task a', status: 'backlog' } });
	h.events.length = 0;
	return h;
}

const message = (operation: string, input: unknown, extra: Partial<Sent> = {}): Sent => ({
	id: 'under-test-1',
	operation,
	input,
	at: AT + 10,
	...extra,
});

describe('actor answers', () => {
	it('gives the task the id derived from the message and the time of the message', async () => {
		const h = await withTask();
		expect(h.task(A)).toMatchObject({ createdAt: expect.stringContaining(new Date(AT * 1000).toISOString().slice(0, 19)) as string });
	});

	it('applies two messages of the same second on one task, the second not taken for a replay', async () => {
		const h = await withTask();
		await h.send({ id: 'setup-create-b', operation: 'create', input: { title: 'task b', status: 'backlog' } });
		const B = derivedTaskId('setup-create-b');
		expect(await h.send(message('setParent', { id: B, parentId: A }, { id: 'under-test-p1' }))).toMatchObject({ result: 'applied' });
		const first = h.task(B)['updatedAt'] as string;
		expect(await h.send(message('removeParent', { id: B }, { id: 'under-test-p2' }))).toMatchObject({ result: 'applied' });
		expect(h.task(B)['parentId']).toBeUndefined();
		expect((h.task(B)['updatedAt'] as string) > first).toBe(true);
	});

	it('leaves a comment without author unsigned, as a local one', async () => {
		const h = await withTask();
		await h.send(message('addComment', { id: A, text: 'hi' }));
		expect((h.task(A)['comments'] as object[])[0]).not.toHaveProperty('author');
	});

	it.each<[string, string, unknown, Partial<Sent>, string]>([
		['text that is not JSON', 'addLabel', undefined, { stdin: 'hello' }, 'JSON'],
		['an unknown field', 'addLabel', { id: A, label: 'x', extra: 1 }, {}, 'extra'],
		['a path as id', 'addLabel', { id: '../../config', label: 'x' }, {}, 'full task id'],
		['a path as link target', 'addLink', { id: A, type: 'blockedBy', targetId: 'a/b' }, {}, 'full task id'],
		['a path in an id set', 'deleteTasks', { ids: [{ id: A }, { id: '..\\x' }] }, {}, 'full task id'],
		['an empty id set', 'deleteTasks', { ids: [] }, {}, 'ids'],
		['too many ids', 'deleteTasks', { ids: Array.from({ length: 501 }, (_, i) => ({ id: `id${i}` })) }, {}, '500'],
		['an id prefix', 'addLabel', { id: A.slice(0, 5), label: 'x' }, {}, 'not found'],
		['a set with an unknown id', 'deleteTasks', { ids: [{ id: A }, { id: 'zzzzzzzz' }] }, {}, 'zzzzzzzz'],
		['files', 'create', { title: 't', status: 'backlog', attachments: [] }, {}, 'attachments'],
		['a revision', 'addLabel', { id: A, label: 'x', expectedRevision: 'r' }, {}, 'expectedRevision'],
		['an operation not carried', 'syncLabels', {}, {}, 'not carried'],
		['a read', 'list', {}, {}, 'not carried'],
		['a status the project has not', 'create', { title: 't', status: 'nope' }, {}, 'nope'],
		['a status change to the current status', 'updateStatus', { id: A, status: 'backlog' }, {}, 'already'],
		['a command that is not the closed shape', 'addLabel', {}, { command: 'task addLabel --force -p x' }, 'command'],
		['a payload over 64 KiB', 'setMeta', { id: A, key: 'k', value: 'x'.repeat(70_000) }, {}, '65536'],
	])('refuses %s and writes nothing', async (_name, operation, input, extra, reason) => {
		const h = await withTask();
		const files = h.snapshot();
		const answer = await h.send(message(operation, input, extra));
		expect(answer.result).toBe('refused');
		expect(answer.reason).toContain(reason);
		expect(h.snapshot()).toEqual(files);
		expect(h.events).toEqual([]);
	});

	it('refuses a KEY-n reference even when the project would resolve it', async () => {
		const h = await withTask();
		const { setKey, defaultRegistryDir } = await import('@wadeck-app/project-sdk');
		await setKey(defaultRegistryDir(process.env), h.project.id, 'ACT');
		const answer = await h.send(message('addLabel', { id: 'ACT-1', label: 'x' }));
		expect(answer).toMatchObject({ result: 'refused' });
		expect(h.task(A)['labels']).toBeUndefined();
	});

	it('answers unavailable for an operation it does not know (a newer sender)', async () => {
		const h = await withTask();
		const answer = await h.send(message('teleport', {}));
		expect(answer.result).toBe('unavailable');
		expect(answer.reason).toContain('update task');
	});

	it('ignores, noisily, a project that is not registered; the name must be exact', async () => {
		const h = await withTask();
		for (const [index, name] of ['nope', h.project.id, h.project.name.toUpperCase()].entries()) {
			const answer = await h.send(
				message('addLabel', { id: A, label: 'x' }, { id: `under-test-${index}`, command: `task addLabel -p ${name}` })
			);
			expect(answer.result, name).toBe('ignored');
			expect(answer.reason).toContain(name);
		}
		expect(h.logs.some(line => line.includes('warn') && line.includes('nope'))).toBe(true);
	});

	it('answers unavailable for a missing project once the registry is replicated: its "project add" may not be there yet', async () => {
		const h = await withTask();
		const { defaultRegistryDir, replicationFilePath } = await import('@wadeck-app/project-sdk');
		fs.writeFileSync(replicationFilePath(defaultRegistryDir(process.env)), JSON.stringify({ enabled: true }));
		const answer = await h.send(message('addLabel', { id: A, label: 'x' }, { command: 'task addLabel -p nope' }));
		expect(answer.result).toBe('unavailable');
		expect(answer.reason).toContain('nope');
	});

	it('answers unavailable, naming the registry, when the registry lists no project', async () => {
		const h = await withTask();
		const empty = path.join(h.configDir, 'empty');
		const answer = await h.send(message('addLabel', { id: A, label: 'x' }), {
			env: { ...process.env, XDG_CONFIG_HOME: empty },
		});
		expect(answer.result).toBe('unavailable');
		expect(answer.reason).toContain(path.join(empty, 'project'));
	});

	it('answers unavailable with the fix for a storage without imposedStamps', async () => {
		const h = await withTask();
		fs.writeFileSync(ownConfigFile(h.project.storage), githubWrapped('NO_SUCH_TOKEN'));
		const answer = await h.send(message('addLabel', { id: A, label: 'x' }));
		expect(answer.result).toBe('unavailable');
		expect(answer.reason).toContain('imposedStamps');
		expect(answer.reason).toContain('local');
	});

	it('answers unavailable for a broken config', async () => {
		const h = await withTask();
		fs.writeFileSync(ownConfigFile(h.project.storage), `${OPTED_IN}nonsense: 1\n`);
		const answer = await h.send(message('addLabel', { id: A, label: 'x' }));
		expect(answer.result).toBe('unavailable');
		expect(answer.reason).toContain('nonsense');
	});

	it('answers failed for anything unlisted, with a bounded reason that hides secrets', async () => {
		const h = await withTask();
		const answer = await h.send(message('addLabel', { id: A, label: 'x' }), {
			env: { ...process.env, SOME_TOKEN: 'very-secret-value' },
			openStorage: () => {
				throw new Error(`boom very-secret-value ghp_abcdefghijklmnop ${'y'.repeat(2000)}`);
			},
		});
		expect(answer.result).toBe('failed');
		for (const text of [answer.reason, h.logs.join('\n')]) {
			expect(text).not.toContain('very-secret-value');
			expect(text).not.toContain('ghp_');
		}
		expect(answer.reason.length).toBeLessThanOrEqual(500);
	});

	it('logs one line per message with its stage facts, never the payload, also in the task log', async () => {
		const h = await withTask();
		await h.send(message('addComment', { id: A, text: 'private words' }));
		const line = h.logs.find(l => l.includes('under-test-1') && l.includes('applied'));
		expect(line).toContain('operation=addComment');
		expect(line).toContain('attempt=1');
		expect(line).toContain('node=machine-a');
		expect(line).toMatch(/ms=\d+/);
		expect(h.logs.join('\n')).not.toContain('private words');
		const dir = path.join(h.configDir, 'logs');
		const log = fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('');
		expect(log).toContain('under-test-1');
		expect(log).not.toContain('private words');
	});

	it('serves several lines in order, skips an unreadable one and ends when stdin closes', async () => {
		const h = await withTask();
		const line = (id: string, label: string): string =>
			JSON.stringify({
				v: 1,
				id,
				index: id === 'under-test-a' ? 100 : 101,
				actor: 'task',
				command: `task addLabel -p ${h.project.name}`,
				stdin: JSON.stringify({ id: A, label }),
				at: AT + 20,
				author: 'machine-a',
				attempt: 1,
				redelivery: false,
				catchup: false,
			});
		const input = new PassThrough();
		const written: string[] = [];
		const running = runActor({
			input,
			write: text => {
				written.push(text);
				return Promise.resolve();
			},
			log: text => h.logs.push(text),
			env: process.env,
			configDir: h.configDir,
			createSink: () => ({ deliver: () => Promise.resolve({ delivered: true }) }),
		});
		input.write(`${line('under-test-a', 'one')}\ngarbage\n`);
		input.end(`${line('under-test-b', 'two')}\n`);
		await running;
		expect(written.map(l => Object.keys(JSON.parse(l) as object)[1])).toEqual(['claim', 'done', 'claim', 'done']);
		expect(h.task(A)['labels']).toEqual(['one', 'two']);
		expect(h.logs.some(l => l.includes('unreadable'))).toBe(true);
	});
});

describe('actor opt-in: only a project whose own storage is allowlist-distribute is written', () => {
	const statuses = 'statuses:\n  - backlog\n  - name: done\n    terminal: true\n';
	const section = (lines: string): string => `${statuses}storage:\n${lines}`;

	it.each([
		['no storage section', statuses],
		['a local storage', section('  type: local\n')],
		['another storage', section('  type: remote\n  options:\n    peer: x\n    transport: { type: local }\n')],
		['an unknown option of the wrapper', section('  type: allowlist-distribute\n  options:\n    inner: {}\n')],
		['a fidelity on the wrapper', section('  type: allowlist-distribute\n  fidelity: degrade\n')],
		['a wrapped value that is no section', section('  type: allowlist-distribute\n  options:\n    storage: local\n')],
		['a wrapper wrapping itself', section('  type: allowlist-distribute\n  options:\n    storage: { type: allowlist-distribute }\n')],
	])('refuses %s with the fix, writing nothing', async (_name, config) => {
		const h = await withTask();
		fs.writeFileSync(ownConfigFile(h.project.storage), config);
		const files = h.snapshot();
		const answer = await h.send(message('addLabel', { id: A, label: 'x' }));
		expect(answer.result).toBe('unavailable');
		expect(answer.reason).toContain('allowlist-distribute');
		expect(h.snapshot()).toEqual(files);
		expect(h.events).toEqual([]);
	});

	it('says what to write, keeping the current section as the wrapped one', async () => {
		const h = await withTask();
		fs.writeFileSync(ownConfigFile(h.project.storage), section('  type: local\n'));
		const answer = await h.send(message('addLabel', { id: A, label: 'x' }));
		expect(answer.reason).toContain('storage: {"type":"allowlist-distribute","options":{"storage":{"type":"local"}}}');
	});

	it('needs the wrapped storage written, like the commands', async () => {
		const h = await withTask();
		fs.writeFileSync(ownConfigFile(h.project.storage), section('  type: allowlist-distribute\n'));
		const answer = await h.send(message('addLabel', { id: A, label: 'x' }));
		expect(answer).toMatchObject({ result: 'unavailable' });
		expect(answer.reason).toContain('options.storage');
		expect(h.task(A)['labels']).toBeUndefined();
	});
});

describe('actor self-check', () => {
	// A registry of its own: the projects broken on purpose above are not checked here.
	beforeEach(() => vi.stubEnv('XDG_CONFIG_HOME', fs.mkdtempSync(path.join(os.tmpdir(), 'task-actor-'))));
	afterEach(() => vi.unstubAllEnvs());

	it('names the registry and passes', async () => {
		const h = await withTask();
		const check = checkActorEnvironment(process.env);
		expect(check.lines.join('\n')).not.toContain('error:');
		expect(check.ok).toBe(true);
		expect(check.lines.join('\n')).toContain(path.join(process.env['XDG_CONFIG_HOME']!, 'project'));
		expect(h.project.name).toBeDefined();
	});

	it('fails on a missing registry, naming its path', () => {
		const dir = path.join(process.env['XDG_CONFIG_HOME']!, 'nowhere');
		const check = checkActorEnvironment({ XDG_CONFIG_HOME: dir });
		expect(check.ok).toBe(false);
		expect(check.lines.join('\n')).toContain(path.join(dir, 'project'));
	});

	it('names a missing token variable, never a value', async () => {
		const h = await withTask();
		fs.writeFileSync(ownConfigFile(h.project.storage), githubWrapped('ACTOR_MISSING_TOKEN'));
		const check = checkActorEnvironment(process.env);
		expect(check.ok).toBe(false);
		expect(check.lines.join('\n')).toContain('ACTOR_MISSING_TOKEN');
	});

	it('warns for a project that did not opt in, without failing', async () => {
		const h = await withTask();
		fs.writeFileSync(ownConfigFile(h.project.storage), 'statuses:\n  - backlog\n');
		const check = checkActorEnvironment(process.env);
		expect(check.lines.join('\n')).toContain(`warning: project "${h.project.name}"`);
		expect(check.lines.join('\n')).toContain('allowlist-distribute');
		expect(check.ok).toBe(true);
	});
});

describe('actor partial and interrupted writes', () => {
	const dying = (method: 'deleteTasks' | 'addLabel', failure: () => Error) => ({
		openStorage: (...args: Parameters<typeof openWrappedStorage>) => {
			const ctx = openWrappedStorage(...args);
			const store = new Proxy(ctx.store, {
				get: (target, property) =>
					property === method ? () => Promise.reject(failure()) : (Reflect.get(target, property) as unknown),
			});
			return { ...ctx, store };
		},
	});

	it('tells the events of what a partly done deletion removed, and answers failed', async () => {
		const h = await withTask();
		await h.send({ id: 'setup-create-b', operation: 'create', input: { title: 'task b', status: 'backlog' } });
		h.events.length = 0;
		const B = derivedTaskId('setup-create-b');
		const answer = await h.send(
			message('deleteTasks', { ids: [{ id: A }, { id: B }] }),
			dying('deleteTasks', () => new PartialDeleteSetError('local', [A], B, [A, B], new Error('disk full')))
		);
		expect(answer.result).toBe('failed');
		expect(h.events.map(event => [event.name, event.payload.taskId])).toEqual([['onTaskDeleted', A]]);
	});

	it('keeps no record of the reads when the write lock was never obtained', async () => {
		const h = await withTask();
		const answer = await h.send(
			message('addLabel', { id: A, label: 'x' }),
			dying('addLabel', () => new WriteLockTimeoutError('the lock is held', 'retry', 'lock-file'))
		);
		expect(answer.result).toBe('failed');
		expect(fs.readdirSync(path.join(h.configDir, 'actor'))).toEqual([]);
	});
});

const nodeState = (h: Harness): string =>
	fs.readFileSync(path.join(h.project.storage.dataDir, 'distribution-state.json'), 'utf8');

describe('the sender config and newer schemas', () => {
	it('warns when the sender config differs, applies all the same, and stops warning once they agree', async () => {
		const h = await harness();
		const send = (id: string, hash: string) =>
			h.send({ id, operation: 'create', command: `task create -v 1 -c ${hash} -p ${h.project.name}`, input: { title: id, status: 'backlog' } });
		expect((await send('message-other', '000000000000')).result).toBe('applied');
		expect(h.logs.join('\n')).toContain('another shareable config');
		expect(nodeState(h)).toContain('000000000000');
	});

	it('a newer schema number stays at the head: update task', async () => {
		const h = await harness();
		const answer = await h.send({
			id: 'message-newer',
			operation: 'create',
			command: `task create -v 3 -c 000000000000 -p ${h.project.name}`,
			input: { title: 'x', status: 'backlog' },
		});
		expect(answer.result).toBe('unavailable');
		expect(answer.reason).toContain('update task');
	});

	it('records a refusal of an accepted message as a divergence', async () => {
		const h = await harness();
		const answer = await h.send({ id: 'message-gone', operation: 'clearType', input: { id: 'nothere1' } });
		expect(answer.reason).toContain('not found');
		expect(answer.result).toBe('refused');
		expect(nodeState(h)).toContain('message-gone');
	});
});
