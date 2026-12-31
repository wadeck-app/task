import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { TaskNotFoundError } from '@wadeck-app/task-core';
import type { TaskBackend } from '@wadeck-app/task-core';

import { describeError } from '../describeError.js';
import { TasksNotNumberedError } from '../errors.js';
import { taskKeyOf, taskNumberOf, withKeyResolution } from './keyResolution.js';
import { openTaskContext } from './openContext.js';
import { listTasks } from '../tasks/read/listTasks.js';
import { showTask } from '../tasks/read/showTask.js';
import { taskLabel } from '../tasks/shared/taskKey.js';
import { projectEnv } from './context.js';

let root: string;

beforeEach(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-service-open-'));
});

afterEach(() => {
	fs.rmSync(root, { recursive: true, force: true });
});

/** A project folder; `numbered` seeds the counter of the index, which is what makes the tasks created next get a number. */
function openProject(options: { key?: string; numbered: boolean }): ReturnType<typeof openTaskContext> {
	const projectDir = path.join(root, `project-${options.key ?? 'nokey'}-${options.numbered ? 'n' : 'u'}`);
	fs.mkdirSync(path.join(projectDir, 'data', 'tasks'), { recursive: true });
	fs.mkdirSync(path.join(projectDir, 'config'), { recursive: true });
	fs.writeFileSync(path.join(projectDir, 'config', 'config.yml'), 'statuses:\n  - todo\n  - done\n', 'utf8');
	if (options.numbered) {
		fs.writeFileSync(
			path.join(projectDir, 'data', 'task-index.json'),
			JSON.stringify({ tasks: [], typesMirrored: true, nextNumber: 1 })
		);
	}
	return openTaskContext({
		storage: {
			dataDir: path.join(projectDir, 'data'),
			configFiles: [path.join(projectDir, 'config', 'config.yml')],
		},
		project: { name: 'proj', path: projectDir, ...(options.key === undefined ? {} : { key: options.key }) },
	});
}

describe('taskNumberOf', () => {
	it('reads KEY-n for the project key, any case, and nothing else', () => {
		expect(taskNumberOf('TASK', 'TASK-12')).toBe(12);
		expect(taskNumberOf('TASK', 'task-7')).toBe(7);
		expect(taskNumberOf('TASK', ' TASK-7 ')).toBe(7);
		expect(taskNumberOf('TASK', 'OTHER-12')).toBeUndefined();
		expect(taskNumberOf('TASK', 'TASK-0')).toBeUndefined();
		expect(taskNumberOf('TASK', 'TASK-')).toBeUndefined();
		expect(taskNumberOf('TASK', 'TASK-1a')).toBeUndefined();
		expect(taskNumberOf('TASK', 'a1b2c3d4')).toBeUndefined();
	});
});

describe('KEY-n resolution on a local project with a key', () => {
	it('findByPrefix and resolve answer the task of that number, id prefixes still work', async () => {
		const ctx = openProject({ key: 'TASK', numbered: true });
		const first = await ctx.store.create({ title: 'first', status: 'todo' });
		const second = await ctx.store.create({ title: 'second', status: 'todo' });

		expect(first.number).toBe(1);
		expect((await ctx.store.findByPrefix('TASK-2')).id).toBe(second.id);
		expect((await ctx.store.findByPrefix('task-1')).id).toBe(first.id);
		expect((await ctx.store.resolve('TASK-2')).id).toBe(second.id);
		expect((await ctx.store.findByPrefix(second.id.slice(0, 4))).id).toBe(second.id);
		expect((await ctx.store.get(first.id)).id).toBe(first.id);
		await ctx.dispose?.();
	});

	it('an unknown number is a TaskNotFoundError naming the reference', async () => {
		const ctx = openProject({ key: 'TASK', numbered: true });
		await ctx.store.create({ title: 'first', status: 'todo' });

		await expect(ctx.store.findByPrefix('TASK-12')).rejects.toThrow(TaskNotFoundError);
		await expect(ctx.store.resolve('TASK-12')).rejects.toThrow('Task not found: TASK-12');
		await ctx.dispose?.();
	});

	it('another key is not a reference: the text goes to the backend as before', async () => {
		const ctx = openProject({ key: 'TASK', numbered: true });
		await ctx.store.create({ title: 'first', status: 'todo' });

		await expect(ctx.store.findByPrefix('OTHER-1')).rejects.toMatchObject({
			name: 'TaskNotFoundError',
			taskId: 'OTHER-1',
		});
		await ctx.dispose?.();
	});

	it('a project that got its key after it held tasks is numbered when opened, in creation order, and the next task follows', async () => {
		// Tasks created while the project had no key (so no number), then the key is set: the next open numbers them.
		const before = openProject({ numbered: false });
		// Distinct creation instants: two tasks of the same millisecond have no order, the test would depend on their random ids.
		vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-01-01T10:00:00.000Z') });
		const first = await before.store.create({ title: 'first', status: 'todo' });
		vi.setSystemTime(Date.parse('2027-01-01T10:00:01.000Z'));
		const second = await before.store.create({ title: 'second', status: 'todo' });
		vi.useRealTimers();
		expect([first.number, second.number]).toEqual([undefined, undefined]);
		await before.dispose?.();

		const keyed = openTaskContext({ storage: before.storage, project: { name: 'proj', key: 'VCHECK' } });
		const third = await keyed.store.create({ title: 'third', status: 'todo' });

		expect(third.number).toBe(3);
		expect((await keyed.store.findByPrefix('VCHECK-1')).id).toBe(first.id);
		expect((await keyed.store.findByPrefix('VCHECK-2')).id).toBe(second.id);
		await keyed.dispose?.();
	});

	it('a fresh project that has a key gives number 1 to its first task', async () => {
		const ctx = openProject({ key: 'FRESH', numbered: false });

		expect((await ctx.store.create({ title: 'first', status: 'todo' })).number).toBe(1);
		await ctx.dispose?.();
	});

	it('a project without key does not read KEY-n at all', async () => {
		const ctx = openProject({ numbered: true });
		await ctx.store.create({ title: 'first', status: 'todo' });

		await expect(ctx.store.findByPrefix('TASK-1')).rejects.toMatchObject({ taskId: 'TASK-1' });
		await ctx.dispose?.();
	});

	it('events keep their identity: the project environment carries no key', () => {
		const ctx = openProject({ key: 'TASK', numbered: true });

		expect(Object.keys(projectEnv(ctx))).toEqual(['taskProjectName', 'taskProjectPath']);
	});
});

describe('taskKey in the JSON answers', () => {
	it('show and list carry taskKey (right after id) for a numbered task of a local project with a key', async () => {
		const ctx = openProject({ key: 'TASK', numbered: true });
		const created = await ctx.store.create({ title: 'first', status: 'todo' });

		const shown = await showTask(ctx, { id: 'TASK-1' });
		expect(shown['id']).toBe(created.id);
		expect(shown['taskKey']).toBe('TASK-1');
		expect(Object.keys(shown).slice(0, 2)).toEqual(['id', 'taskKey']);
		const rows = await listTasks(ctx, {});
		expect(rows.map(row => row.taskKey)).toEqual(['TASK-1']);
		const dispatched = await listTasks(ctx, { statuses: ['todo'] });
		expect(dispatched.map(row => row.taskKey)).toEqual(['TASK-1']);
		expect(taskLabel(ctx, created)).toBe(`TASK-1 (${created.id})`);
		await ctx.dispose?.();
	});

	it('the parent and the children of a show carry their key', async () => {
		const ctx = openProject({ key: 'TASK', numbered: true });
		const parent = await ctx.store.create({ title: 'parent', status: 'todo' });
		await ctx.store.create({ title: 'child', status: 'todo', parentId: parent.id });

		const shown = await showTask(ctx, { id: 'TASK-2', withParent: true });
		expect((shown['parent'] as { taskKey: string }).taskKey).toBe('TASK-1');
		const top = await showTask(ctx, { id: 'TASK-1', withChildren: true });
		expect((top['children'] as Array<{ taskKey: string }>).map(child => child.taskKey)).toEqual(['TASK-2']);
		await ctx.dispose?.();
	});

	it('taskKey is the task id (never null, never absent) without a project key, or without a number', async () => {
		const noKey = openProject({ numbered: true });
		const created = await noKey.store.create({ title: 'first', status: 'todo' });
		expect(created.number).toBe(1);
		expect((await showTask(noKey, { id: created.id }))['taskKey']).toBe(created.id);
		expect((await listTasks(noKey, {})).map(row => row.taskKey)).toEqual([created.id]);
		expect(taskLabel(noKey, created)).toBe(created.id);

		// A keyed local project is always numbered when opened, so a task without number only exists in a project without key.
		const unnumbered = openProject({ numbered: false });
		const plain = await unnumbered.store.create({ title: 'first', status: 'todo' });
		expect((await showTask(unnumbered, { id: plain.id }))['taskKey']).toBe(plain.id);
		expect((await listTasks(unnumbered, {})).map(row => row.taskKey)).toEqual([plain.id]);
		await noKey.dispose?.();
		await unnumbered.dispose?.();
	});
});

describe('a storage that is not local keeps its own ids', () => {
	function fakeBackend(kind: string): { backend: TaskBackend; calls: string[] } {
		const calls: string[] = [];
		const backend = {
			kind,
			findByPrefix: (text: string) => {
				calls.push(`findByPrefix:${text}`);
				return Promise.reject(new TaskNotFoundError(text));
			},
			resolve: (text: string) => {
				calls.push(`resolve:${text}`);
				return Promise.reject(new TaskNotFoundError(text));
			},
			list: () => {
				calls.push('list');
				return Promise.resolve([{ id: 'abc', number: 1 }]);
			},
		} as unknown as TaskBackend;
		return { backend, calls };
	}

	it('migrating: the backend is returned as it is and KEY-n is passed through', async () => {
		const { backend, calls } = fakeBackend('migrating');

		const wrapped = withKeyResolution(backend, 'TASK');
		expect(wrapped).toBe(backend);
		await expect(wrapped.findByPrefix('TASK-1')).rejects.toThrow(TaskNotFoundError);
		expect(calls).toEqual(['findByPrefix:TASK-1']);
	});

	it.each(['github', 'gitlab'])('%s: KEY-n is the task whose id is n, with no listing', async kind => {
		const { backend, calls } = fakeBackend(kind);

		const wrapped = withKeyResolution(backend, 'TASK');
		await expect(wrapped.findByPrefix('task-12')).rejects.toThrow(TaskNotFoundError);
		await expect(wrapped.resolve('TASK-7')).rejects.toThrow(TaskNotFoundError);
		await expect(wrapped.findByPrefix('12')).rejects.toThrow(TaskNotFoundError);
		await expect(wrapped.findByPrefix('OTHER-3')).rejects.toThrow(TaskNotFoundError);
		expect(calls).toEqual(['findByPrefix:12', 'resolve:7', 'findByPrefix:12', 'findByPrefix:OTHER-3']);
	});

	it('builds the key of a forge task from its id, of a local task from its number, of a migrating task never', () => {
		const github = { project: { key: 'TASK' }, store: { kind: 'github' } };
		expect(taskKeyOf(github, { id: '12' })).toBe('TASK-12');
		expect(taskKeyOf({ ...github, store: { kind: 'gitlab' } }, { id: '3' })).toBe('TASK-3');
		expect(taskKeyOf(github, { id: 'a1b2c3d4' })).toBeUndefined();
		expect(taskKeyOf(github, { id: '0' })).toBeUndefined();
		expect(taskKeyOf({ project: {}, store: { kind: 'github' } }, { id: '12' })).toBeUndefined();
		expect(
			taskKeyOf({ project: { key: 'TASK' }, store: { kind: 'migrating' } }, { id: '12', number: 12 })
		).toBeUndefined();
		expect(taskKeyOf({ project: { key: 'TASK' }, store: { kind: 'local' } }, { id: 'abc', number: 12 })).toBe(
			'TASK-12'
		);
		expect(taskKeyOf({ project: { key: 'TASK' }, store: { kind: 'local' } }, { id: '12' })).toBeUndefined();
	});

	it('the label of a forge task is the key alone, that of a local task adds the id', () => {
		const forge = { project: { key: 'TASK' }, store: { kind: 'github' } } as unknown as Parameters<
			typeof taskLabel
		>[0];
		expect(taskLabel(forge, { id: '12' })).toBe('TASK-12');
		expect(taskLabel(forge, { id: 'abc' })).toBe('abc');
	});

	it('a project not numbered yet answers TasksNotNumberedError (a TaskNotFoundError) with the numbering fix', async () => {
		const backend = {
			kind: 'local',
			list: () => Promise.resolve([{ id: 'abc' }, { id: 'def' }]),
			findByPrefix: () => Promise.reject(new Error('not reached')),
		} as unknown as TaskBackend;

		const error = await withKeyResolution(backend, 'TASK', 'shop')
			.findByPrefix('TASK-1')
			.catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(TasksNotNumberedError);
		expect(error).toBeInstanceOf(TaskNotFoundError);
		expect((error as TasksNotNumberedError).message).toContain('key TASK but its tasks are not numbered yet');
		expect((error as TasksNotNumberedError).hint).toContain('node scripts/number-project-tasks.mjs shop');
		expect(describeError(error)).toMatchObject({ kind: 'not-found', details: { projectKey: 'TASK' } });
		expect(describeError(error).hint).toContain('--apply');
	});

	it('a project with some numbered tasks, or none at all, keeps the plain "not found"', async () => {
		const numbered = {
			kind: 'local',
			list: () => Promise.resolve([{ id: 'abc', number: 1 }, { id: 'def' }]),
		} as unknown as TaskBackend;
		const empty = { kind: 'local', list: () => Promise.resolve([]) } as unknown as TaskBackend;

		for (const backend of [numbered, empty]) {
			const error = await withKeyResolution(backend, 'TASK')
				.findByPrefix('TASK-9')
				.catch((caught: unknown) => caught);
			expect(error).toBeInstanceOf(TaskNotFoundError);
			expect(error).not.toBeInstanceOf(TasksNotNumberedError);
		}
	});

	it('a local backend delegates every other method untouched', async () => {
		const { backend, calls } = fakeBackend('local');

		const wrapped = withKeyResolution(backend, 'TASK');
		expect(wrapped.kind).toBe('local');
		await wrapped.list();
		expect(calls).toEqual(['list']);
		await expect(wrapped.findByPrefix('a1b2')).rejects.toThrow(TaskNotFoundError);
		expect(calls).toEqual(['list', 'findByPrefix:a1b2']);
	});
});
