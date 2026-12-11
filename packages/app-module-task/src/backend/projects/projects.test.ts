import * as fs from 'node:fs';
import * as path from 'node:path';

import { createLocalBackend } from '@wadeck-app/task-core';

import { RequestError, toHttpError } from '../http/errors.js';
import { listProjects, openProject, readProjects } from './projects.js';
import { createTestWorld, type TestWorld } from '../testing/testHelpers.js';

let world: TestWorld;

beforeEach(() => {
	world = createTestWorld();
});
afterEach(() => world.cleanup());

function failure(call: () => unknown): RequestError {
	try {
		call();
	} catch (error) {
		expect(error).toBeInstanceOf(RequestError);
		return error as RequestError;
	}
	throw new Error('expected the call to throw a RequestError');
}

describe('openProject', () => {
	it('opens a registered project given by ?project (id) and builds a service context over its store', async () => {
		const id = await world.createProject('alpha');
		const ctx = openProject(id);
		expect(ctx.project).toEqual({ id, name: 'alpha', path: world.dirOf(id) });
		expect(ctx.config.statuses).toEqual(['backlog', 'in-progress', 'done']);
		expect(await ctx.store.list()).toEqual([]);
	});

	it('opens a registered project by name (case-insensitive) and by a unique id prefix', async () => {
		const id = await world.createProject('alpha');
		expect(openProject('ALPHA').project.id).toBe(id);
		expect(openProject(id.slice(0, 4)).project.id).toBe(id);
	});

	it('uses the configured statuses of the project (its config in the registry)', async () => {
		const id = await world.createProject('alpha', {
			configYml: 'statuses:\n  - todo\n  - name: shipped\n    terminal: true\n',
		});
		expect(openProject(id).config.terminalStatuses).toEqual(['shipped']);
	});

	it('uses the only registered project when the param is missing', async () => {
		const id = await world.createProject('alpha');
		expect(openProject(undefined).project.id).toBe(id);
	});

	it('400 when the param is missing and several projects are registered, listing them', async () => {
		const a = await world.createProject('alpha');
		const b = await world.createProject('beta');
		const error = failure(() => openProject(undefined));
		expect(error.status).toBe(400);
		expect(error.extra).toEqual({ registeredProjects: [world.dirOf(a), world.dirOf(b)] });
		expect(error.hint).toContain('?project=');
		expect(error.hint).toContain(`alpha (${a})`);
	});

	it('404 when the param is missing and nothing is registered, telling to use the project CLI', () => {
		const error = failure(() => openProject(undefined));
		expect(error.status).toBe(404);
		expect(error.hint).toContain('project add');
		expect(error.hint).not.toContain('task init');
	});

	it('404 for a name the registry does not know: its own message and suggestions, plus a hint naming id, name or alias', async () => {
		await world.createProject('alpha');
		const error = failure(() => openProject('alpah'));
		expect(error.status).toBe(404);
		expect(error.message).toContain("no project matches 'alpah'");
		expect(error.hint).toContain('id, name or alias');
		expect(error.extra).toMatchObject({ suggestions: [expect.objectContaining({ text: 'alpha' })] });
	});

	it('404 for the absolute directory of a registered project: it is no project reference', async () => {
		const id = await world.createProject('alpha');
		const dir = world.dirOf(id);
		const error = failure(() => openProject(dir));
		expect(error.status).toBe(404);
		expect(error.message).toContain('no project matches');
		expect(error.message).toContain(dir);
		expect(error.hint).toContain('id, name or alias');
		expect(error.hint).not.toContain('no longer accepted');
		expect(error.hint).toContain('/api/modules/task/projects');
	});

	it('404 for a name~hex slug, also when its name is a registered project', async () => {
		await world.createProject('alpha');
		const error = failure(() => openProject('alpha~0a1b2c'));
		expect(error.status).toBe(404);
		expect(error.message).toContain('no project matches');
		expect(error.message).toContain('alpha~0a1b2c');
		expect(error.hint).toContain('id, name or alias');
		expect(error.hint).not.toContain('slug');
		expect(error.hint).not.toContain('no longer accepted');
	});

	it('400 for a project whose config.yml still has hooks: the file and key in the message, the fix in the hint', async () => {
		const id = await world.createProject('alpha', { configYml: 'hooks:\n  onTaskCreated: echo hi\n' });
		let thrown: unknown;
		try {
			openProject(id);
		} catch (error) {
			thrown = error;
		}
		const answer = toHttpError(thrown);
		expect(answer.status).toBe(400);
		expect(answer.body['error']).toContain('config.yml: hooks: not supported');
		expect(answer.body['hint']).toContain('.queue/subscribers.yml');
	});

	it('a registered project with no data yet opens an empty store: its data is in the registry', async () => {
		const id = await world.createProject('alpha');
		expect(await openProject(id).store.list()).toEqual([]);
	});

	it('propagates a corrupt registry as the registry error (mapped to 500 with its fix), never as an empty list', () => {
		fs.mkdirSync(world.registryDir, { recursive: true });
		fs.writeFileSync(path.join(world.registryDir, 'registry.json'), '{not json');
		expect(() => openProject(undefined)).toThrow(/registry\.json/);
	});
});

describe('listProjects', () => {
	it('reports each registered project with its open count and the link to its tasks page (by id)', async () => {
		const a = await world.createProject('alpha');
		const b = await world.createProject('beta');
		expect(await listProjects()).toEqual([
			{
				id: a,
				name: 'alpha',
				path: world.dirOf(a),
				favorite: false,
				priority: 'normal',
				exists: true,
				openCount: 0,
				error: null,
				href: `/modules/task/tasks/p/${a}`,
			},
			{
				id: b,
				name: 'beta',
				path: world.dirOf(b),
				favorite: false,
				priority: 'normal',
				exists: true,
				openCount: 0,
				error: null,
				href: `/modules/task/tasks/p/${b}`,
			},
		]);
	});

	it('counts only the non-terminal tasks as open', async () => {
		const id = await world.createProject('alpha', {
			configYml: 'statuses:\n  - backlog\n  - name: done\n    terminal: true\n',
		});
		const store = createLocalBackend(path.join(world.dataDirOf(id), 'tasks'));
		await store.create({ title: 'open', status: 'backlog' });
		await store.create({ title: 'closed', status: 'done' });
		expect((await listProjects())[0]).toMatchObject({ openCount: 1, error: null });
	});

	it('reports an unreadable project (corrupt config.yml) with its reason instead of a zero count', async () => {
		const id = await world.createProject('alpha', { configYml: 'statuses: [unclosed' });
		const [listing] = await listProjects();
		expect(listing).toMatchObject({ id, path: world.dirOf(id), openCount: null, href: null });
		expect(listing!.error).toEqual(expect.any(String));
		expect(listing!.error).not.toBe('');
	});

	it('is empty when nothing is registered', async () => {
		expect(await listProjects()).toEqual([]);
	});

	it('ignores a projects.json next to the module config, corrupt or not', async () => {
		fs.mkdirSync(world.configDir, { recursive: true });
		const stray = path.join(world.root, 'stray');
		fs.mkdirSync(stray);
		fs.writeFileSync(path.join(world.configDir, 'projects.json'), JSON.stringify([stray]));
		expect(await listProjects()).toEqual([]);
		fs.writeFileSync(path.join(world.configDir, 'projects.json'), '{not json');
		expect(await readProjects()).toEqual({ projects: [], registryProblem: null });
	});
});
