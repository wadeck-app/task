import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { loadRegistry } from '@wadeck-app/project-sdk';
import { UnknownPriorityError } from '@wadeck-app/task-core';

import { openResolvedProject, openTaskContext } from './openContext.js';
import { resolveProject } from '../projects/resolveProject.js';
import { ownConfigFile, registryStorage } from '../projects/storage.js';
import type { TaskStorage } from '../projects/storage.js';
import { createSharedRegistrySandbox } from '../testing/testHelpers.js';
import type { SharedRegistrySandbox } from '../testing/testHelpers.js';

// The tool folder of a project is `projects/<id>-<slug>` (or the legacy `projects/<id>`): look for both.
function toolFoldersOf(registryDir: string, id: string): string[] {
	const dir = path.join(registryDir, 'projects');
	return fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => name === id || name.startsWith(`${id}-`)) : [];
}

let root: string;

beforeEach(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-service-open-'));
});

afterEach(() => {
	fs.rmSync(root, { recursive: true, force: true });
});

/** A plain storage (data folder + config file) standing in for the registry folders of a project. */
function storageOf(projectDir: string): TaskStorage {
	return {
		dataDir: path.join(projectDir, 'data'),
		configFiles: [path.join(projectDir, 'config', 'config.yml')],
	};
}

function initProject(configYml: string): string {
	const projectDir = path.join(root, 'my-project');
	fs.mkdirSync(path.join(projectDir, 'data', 'tasks'), { recursive: true });
	fs.mkdirSync(path.join(projectDir, 'config'), { recursive: true });
	fs.writeFileSync(path.join(projectDir, 'config', 'config.yml'), configYml, 'utf8');
	return projectDir;
}

/** A context on the folders of a directory, named after the directory. */
function open(projectDir: string, globalConfigDir?: string): ReturnType<typeof openTaskContext> {
	return openTaskContext({
		storage: storageOf(projectDir),
		globalConfigDir,
		project: { name: path.basename(projectDir), path: projectDir },
	});
}

describe('openTaskContext', () => {
	it('names the project after its directory and keeps the directory as path', () => {
		const projectDir = initProject('statuses:\n  - todo\n  - done\n');
		expect(open(projectDir).project).toEqual({ name: 'my-project', path: projectDir });
	});

	it('takes the identity of a registered project (id and name of the shared registry)', async () => {
		const projectDir = initProject('statuses:\n  - todo\n');

		const { project, store } = openTaskContext({
			storage: storageOf(projectDir),
			project: { id: 'a1b2c3d4', name: 'shop', path: projectDir },
		});

		expect(project).toEqual({ id: 'a1b2c3d4', name: 'shop', path: projectDir });
		expect((await store.create({ title: 'x', status: 'todo' })).id).toBeTruthy();
		expect(fs.readdirSync(path.join(projectDir, 'data', 'tasks'))).not.toEqual([]);
	});

	it('hands the priorities of the project config to the local backend', async () => {
		const projectDir = initProject('priorities: [p0, p1]\ndefaults:\n  priority: p1\n');
		const { store } = open(projectDir);
		const task = await store.create({ title: 'x', status: 'backlog' });

		expect((await store.setPriority!(task.id, 'p0')).priority).toBe('p0');
		await expect(store.setPriority!(task.id, 'urgent')).rejects.toBeInstanceOf(UnknownPriorityError);
	});

	it('has no id key for a project that is not registered', () => {
		const projectDir = initProject('statuses:\n  - todo\n');

		expect(Object.keys(open(projectDir).project)).toEqual(['name', 'path']);
	});

	it('resolves the project config.yml', () => {
		const projectDir = initProject('statuses:\n  - todo\n  - name: done\n    terminal: true\n');
		const { config } = open(projectDir);
		expect(config.statuses).toEqual(['todo', 'done']);
		expect(config.terminalStatuses).toEqual(['done']);
	});

	it('stores tasks under <data>/tasks', async () => {
		const projectDir = initProject('statuses:\n  - todo\n');
		const { store } = open(projectDir);
		const task = await store.create({ title: 'hello', status: 'todo' });
		expect(fs.readdirSync(path.join(projectDir, 'data', 'tasks')).some(file => file.includes(task.id))).toBe(true);
	});

	it('reads the global defaults from the given global config dir', () => {
		const projectDir = initProject('statuses:\n  - todo\n');
		const globalDir = path.join(root, 'global');
		fs.mkdirSync(globalDir);
		fs.writeFileSync(path.join(globalDir, 'config.yml'), 'defaults:\n  priority: high\n', 'utf8');
		expect(open(projectDir, globalDir).config.defaults.priority).toBe('high');
	});

	it('refuses a hooks key in the global config dir, naming the file', () => {
		const projectDir = initProject('statuses:\n  - todo\n');
		const globalDir = path.join(root, 'global');
		fs.mkdirSync(globalDir);
		fs.writeFileSync(path.join(globalDir, 'config.yml'), 'hooks:\n  onTaskCreated: echo hi\n', 'utf8');
		expect(() => open(projectDir, globalDir)).toThrow(path.join(globalDir, 'config.yml'));
	});

	it('fails loudly on an invalid config.yml instead of falling back to defaults', () => {
		const projectDir = initProject('statuses: []\n');
		expect(() => open(projectDir)).toThrow('at least one status');
	});
});

describe('openTaskContext: a project of the shared registry', () => {
	let sandbox: SharedRegistrySandbox;

	beforeEach(() => {
		sandbox = createSharedRegistrySandbox();
	});

	afterEach(() => {
		sandbox.cleanup();
	});

	async function registryStorageOf(name: string, dir: string | undefined = sandbox.dir(name)) {
		const project = await sandbox.register(name, dir);
		const storage = registryStorage(loadRegistry(sandbox.registryDir), sandbox.registryDir, project);
		return { project, storage };
	}

	it('keeps the tasks in <data>/tasks and the index in <data>/task-index.json, created by the first write', async () => {
		const { project, storage } = await registryStorageOf('shop');
		const { store, storage: used } = openTaskContext({ storage, project: { id: project.id, name: 'shop' } });
		expect(fs.existsSync(storage.dataDir)).toBe(false);

		const task = await store.create({ title: 'first', status: 'backlog' });

		expect(used).toBe(storage);
		expect(fs.existsSync(path.join(storage.dataDir, 'tasks', `${task.id}.json`))).toBe(true);
		expect(fs.existsSync(path.join(storage.dataDir, 'task-index.json'))).toBe(true);
		// Nothing is written in the project folder.
		expect(fs.existsSync(path.join(sandbox.dir('shop'), '.task'))).toBe(false);
	});

	it('stamps the writes with the injected clock and keeps a fixed id (the applier of a replicated entry)', async () => {
		const { project, storage } = await registryStorageOf('shop');
		const at = '2026-12-25T10:00:00.000Z';
		const { store } = openTaskContext({ storage, project: { id: project.id, name: 'shop' }, now: () => at });

		const task = await store.create({ title: 'replicated', status: 'backlog', id: 'abcd1234' });

		expect(task.id).toBe('abcd1234');
		expect(task.createdAt).toBe(at);
		// A second create with the same id never overwrites.
		await expect(store.create({ title: 'again', status: 'backlog', id: 'abcd1234' })).rejects.toThrow();
	});

	it('reading a fresh project creates nothing', async () => {
		const { project, storage } = await registryStorageOf('shop');

		const { store } = openTaskContext({ storage, project: { id: project.id, name: 'shop' } });

		expect(await store.list()).toEqual([]);
		expect(toolFoldersOf(sandbox.registryDir, project.id)).toEqual([]);
	});

	it('resolves the config from the project config layers', async () => {
		const { project, storage } = await registryStorageOf('shop');
		fs.mkdirSync(path.dirname(ownConfigFile(storage)), { recursive: true });
		fs.writeFileSync(ownConfigFile(storage), 'types:\n  - bug\n');

		const { config } = openTaskContext({ storage, project: { id: project.id, name: 'shop' } });

		expect(config.types).toEqual(['bug']);
	});

	it('never reads a .task folder of the main path: its tasks and config are not seen, the project is fresh, nothing is written there', async () => {
		const dir = sandbox.dir('shop');
		fs.mkdirSync(path.join(dir, '.task', 'tasks'), { recursive: true });
		fs.writeFileSync(path.join(dir, '.task', 'tasks', 'one.json'), '{}');
		fs.writeFileSync(path.join(dir, '.task', 'config.yml'), 'types:\n  - old\n');
		const { project, storage } = await registryStorageOf('shop', dir);

		const ctx = openTaskContext({ storage, project: { id: project.id, name: 'shop', path: dir } });

		expect(await ctx.store.list()).toEqual([]);
		expect(ctx.config.types).toEqual([]);
		expect(fs.existsSync(storage.dataDir)).toBe(false);
		expect(fs.readdirSync(path.join(dir, '.task', 'tasks'))).toEqual(['one.json']);
	});

	it('a registry project with no data anywhere is fresh: it opens', async () => {
		const { project, storage } = await registryStorageOf('shop');

		const ctx = openTaskContext({ storage, project: { id: project.id, name: 'shop' } });

		expect(ctx.storage).toBe(storage);
	});

	it('a virtual project has data, and no path in its identity', async () => {
		const { project, storage } = await registryStorageOf('notes', undefined);

		const { project: identity, store } = openTaskContext({ storage, project: { id: project.id, name: 'notes' } });
		await store.create({ title: 't', status: 'backlog' });

		expect(identity).toEqual({ id: project.id, name: 'notes' });
		expect(fs.readdirSync(path.join(storage.dataDir, 'tasks'))).toHaveLength(1);
	});
});

describe('openResolvedProject', () => {
	let sandbox: SharedRegistrySandbox;

	beforeEach(() => {
		sandbox = createSharedRegistrySandbox();
	});

	afterEach(() => {
		sandbox.cleanup();
	});

	it('opens a registered project on its registry data, with its id, name and main path', async () => {
		const dir = sandbox.dir('shop');
		const project = await sandbox.register('shop', dir);

		const ctx = openResolvedProject(resolveProject({ cwd: dir, env: sandbox.env }));

		expect(ctx.project).toEqual({ id: project.id, name: 'shop', path: path.resolve(dir) });
		expect(ctx.storage.dataDir).toContain(project.id);
	});
});
