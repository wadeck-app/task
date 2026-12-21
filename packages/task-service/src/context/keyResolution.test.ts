import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { TaskNotFoundError } from '@wadeck-app/task-core';
import type { TaskBackend } from '@wadeck-app/task-core';

import { taskKeyOf, taskNumberOf, withKeyResolution } from './keyResolution.js';
import { openTaskContext } from './openContext.js';
import { listTasks } from '../tasks/listTasks.js';
import { showTask } from '../tasks/showTask.js';
import { taskLabel } from '../tasks/taskKey.js';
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

	it('a project not numbered yet has no number to find', async () => {
		const ctx = openProject({ key: 'TASK', numbered: false });
		await ctx.store.create({ title: 'first', status: 'todo' });

		await expect(ctx.store.findByPrefix('TASK-1')).rejects.toThrow(TaskNotFoundError);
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

describe('key in the JSON answers', () => {
	it('show and list carry key (right after id) for a numbered task of a local project with a key', async () => {
		const ctx = openProject({ key: 'TASK', numbered: true });
		const created = await ctx.store.create({ title: 'first', status: 'todo' });

		const shown = await showTask(ctx, { id: 'TASK-1' });
		expect(shown['id']).toBe(created.id);
		expect(shown['key']).toBe('TASK-1');
		expect(Object.keys(shown).slice(0, 2)).toEqual(['id', 'key']);
		const rows = await listTasks(ctx, {});
		expect(rows.map(row => row.key)).toEqual(['TASK-1']);
		const dispatched = await listTasks(ctx, { statuses: ['todo'] });
		expect(dispatched.map(row => row.key)).toEqual(['TASK-1']);
		expect(taskLabel(ctx, created)).toBe(`TASK-1 (${created.id})`);
		await ctx.dispose?.();
	});

	it('the parent and the children of a show carry their key', async () => {
		const ctx = openProject({ key: 'TASK', numbered: true });
		const parent = await ctx.store.create({ title: 'parent', status: 'todo' });
		await ctx.store.create({ title: 'child', status: 'todo', parentId: parent.id });

		const shown = await showTask(ctx, { id: 'TASK-2', withParent: true });
		expect((shown['parent'] as { key?: string }).key).toBe('TASK-1');
		const top = await showTask(ctx, { id: 'TASK-1', withChildren: true });
		expect((top['children'] as Array<{ key?: string }>).map(child => child.key)).toEqual(['TASK-2']);
		await ctx.dispose?.();
	});

	it('no key property (never null) without a project key, or without a number', async () => {
		const noKey = openProject({ numbered: true });
		const created = await noKey.store.create({ title: 'first', status: 'todo' });
		expect(created.number).toBe(1);
		expect('key' in (await showTask(noKey, { id: created.id }))).toBe(false);
		expect((await listTasks(noKey, {})).some(row => 'key' in row)).toBe(false);
		expect(taskLabel(noKey, created)).toBe(created.id);

		const unnumbered = openProject({ key: 'TASK', numbered: false });
		const plain = await unnumbered.store.create({ title: 'first', status: 'todo' });
		expect('key' in (await showTask(unnumbered, { id: plain.id }))).toBe(false);
		expect((await listTasks(unnumbered, {})).some(row => 'key' in row)).toBe(false);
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

	it.each(['github', 'gitlab', 'remote', 'migrating'])('%s: the backend is returned as it is and KEY-n is passed through', async kind => {
		const { backend, calls } = fakeBackend(kind);

		const wrapped = withKeyResolution(backend, 'TASK');
		expect(wrapped).toBe(backend);
		await expect(wrapped.findByPrefix('TASK-1')).rejects.toThrow(TaskNotFoundError);
		expect(calls).toEqual(['findByPrefix:TASK-1']);
	});

	it('builds no key for a task of a forge, even with a key and a number', () => {
		expect(taskKeyOf({ project: { key: 'TASK' }, store: { kind: 'github' } }, { number: 12 })).toBeUndefined();
		expect(taskKeyOf({ project: { key: 'TASK' }, store: { kind: 'local' } }, { number: 12 })).toBe('TASK-12');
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
