import * as fs from 'node:fs';
import * as path from 'node:path';

import { projectToolDir } from '@wadeck-app/project-sdk';

import { setup, STATUSES_YML } from '../testing/routeHarness.js';
import type { Harness } from '../testing/routeHarness.js';

// TASK-61: a task is NAMED by its `taskKey` (SHOP-1) wherever the module shows it to a person; the id stays in hrefs, urls and action
// params. A KEYED project is used on purpose: in an unkeyed one the key equals the id and nothing would be proven.
// Fixture: SHOP-1 root, SHOP-2 its child (blocked by SHOP-3), SHOP-3 a root task.

let h: Harness;
let project: string;
let root: string;
let child: string;
let blocker: string;

beforeEach(async () => {
	h = setup();
	project = await h.world.createProject('shop', { configYml: STATUSES_YML, key: 'SHOP' });
	root = await create('Root task');
	child = await create('Child task', root);
	blocker = await create('Blocker task');
	const linked = await h.call('POST /tasks/:id/links', {
		params: { id: child },
		query: { project },
		body: { type: 'blockedBy', target: blocker },
	});
	expect(linked.status).toBe(200);
});

afterEach(() => {
	h.world.cleanup();
});

async function create(description: string, parent?: string): Promise<string> {
	const answer = await h.call('POST /tasks', {
		query: { project },
		body: { description, ...(parent === undefined ? {} : { parent }) },
	});
	expect(answer.status).toBe(201);
	return answer.body['task'].id as string;
}

const get = (route: string, params: Record<string, string> = {}, query: Record<string, unknown> = {}) =>
	h.call(route, { params, query: { project, ...query } });

/** Every string of an answer, so a test can say "the id is nowhere in the texts" without naming each field. */
function strings(value: unknown, out: string[] = []): string[] {
	if (typeof value === 'string') out.push(value);
	else if (Array.isArray(value)) for (const item of value) strings(item, out);
	else if (value !== null && typeof value === 'object') for (const item of Object.values(value)) strings(item, out);
	return out;
}

describe('the key, not the id, is what the pages name', () => {
	it('the fixture is keyed: ids are not keys', () => {
		expect(root).not.toBe('SHOP-1');
	});

	it('the related-tasks card of the project module reads "<key> - <status>"', async () => {
		const answer = await h.call('GET /related/project/:projectId', { params: { projectId: project } });
		const subtitles = (answer.body['items'] as Array<{ subtitle: string; url: string }>).map(item => item.subtitle);
		expect(subtitles.sort()).toEqual(['SHOP-1 - backlog', 'SHOP-2 - backlog', 'SHOP-3 - backlog']);
		// The id stays in the url.
		expect(answer.body['items'].some((item: { url: string }) => item.url.endsWith(`/${root}`))).toBe(true);
	});

	it('the tasks list rows carry taskKey, the parent picker and the parent filter text name the key', async () => {
		const answer = await get('GET /tasks', {}, { parent: root });
		expect(answer.status).toBe(200);
		expect(answer.body['tasks'].map((row: { taskKey: string }) => row.taskKey)).toEqual(['SHOP-2']);
		expect(answer.body['parentFilterText']).toBe('Only the direct children of SHOP-1.');
		const all = await get('GET /tasks');
		expect(all.body['parentOptions'].map((option: { label: string }) => option.label).sort()).toEqual([
			'SHOP-1 Root task',
			'SHOP-2 Child task',
			'SHOP-3 Blocker task',
		]);
		// The option VALUE is what the form sends: the id.
		expect(all.body['parentOptions'].map((option: { value: string }) => option.value)).toContain(root);
	});

	it('the cross-project rows carry taskKey', async () => {
		const answer = await h.call('GET /tasks', { query: { allProjects: 'true' } });
		expect(answer.status).toBe(200);
		expect(answer.body['tasks'].map((row: { taskKey: string }) => row.taskKey).sort()).toEqual([
			'SHOP-1',
			'SHOP-2',
			'SHOP-3',
		]);
	});

	it('the picker search hits carry taskKey', async () => {
		const answer = await get('GET /tasks/search', {}, { q: 'Root' });
		expect(answer.body).toEqual([expect.objectContaining({ id: root, taskKey: 'SHOP-1' })]);
	});

	it('the detail names the task, its parent, children, ancestors, blockers and links by key', async () => {
		const answer = await get('GET /tasks/:id', { id: child });
		expect(answer.status).toBe(200);
		const body = answer.body;
		expect(body['task'].taskKey).toBe('SHOP-2');
		expect(body['parent'].taskKey).toBe('SHOP-1');
		expect(body['ancestors'].map((row: { taskKey: string }) => row.taskKey)).toEqual(['SHOP-1']);
		expect(body['parentRow'].taskKey).toBe('SHOP-1');
		expect(body['pillTexts']['parent']).toBe('Parent: Root task');
		expect(body['pills'].find((pill: { key: string }) => pill.key === 'parent').text).toBe('SHOP-1 Root task');
		expect(body['blockers'].map((row: { taskKey: string }) => row.taskKey)).toEqual(['SHOP-3']);
		expect(body['links']['blockedBy'].map((row: { taskKey: string }) => row.taskKey)).toEqual(['SHOP-3']);
		const parentDetail = (await get('GET /tasks/:id', { id: root })).body;
		expect(parentDetail['children'].map((row: { taskKey: string }) => row.taskKey)).toEqual(['SHOP-2']);
		expect(parentDetail['checklistRows'].map((row: { taskKey: string }) => row.taskKey)).toEqual(['SHOP-2']);
		// The id stays in the hrefs and the form bodies.
		expect(parentDetail['checklistRows'][0].id).toBe(child);
		expect(parentDetail['forms'].delete.ids).toBe(root);
	});

	it('the links answer rows and groups carry taskKey', async () => {
		const answer = await get('GET /tasks/:id/links', { id: child });
		const rows = answer.body['rows'] as Array<{ id: string; taskKey: string; href: string }>;
		expect(rows.map(row => row.taskKey)).toEqual(['SHOP-3']);
		expect(rows[0]!.id).toBe(blocker);
		expect(rows[0]!.href).toContain(blocker);
		expect(answer.body['groups'][0].rows[0].taskKey).toBe('SHOP-3');
	});

	it('children, ancestors and both trees carry taskKey', async () => {
		const children = await get('GET /tasks/:id/children', { id: root });
		expect(children.body['children'].map((row: { taskKey: string }) => row.taskKey)).toEqual(['SHOP-2']);
		expect(children.body['rows'].map((row: { taskKey: string }) => row.taskKey)).toEqual(['SHOP-2']);
		const recursive = await get('GET /tasks/:id/children', { id: root }, { recursive: 'true' });
		expect(recursive.body['rows'].map((row: { taskKey: string }) => row.taskKey)).toEqual(['SHOP-2']);
		const ancestors = await get('GET /tasks/:id/ancestors', { id: child });
		expect(ancestors.body['ancestors'].map((row: { taskKey: string }) => row.taskKey)).toEqual(['SHOP-1']);
		const forest = await get('GET /tree');
		expect(forest.body['rows'].map((row: { taskKey: string }) => row.taskKey).sort()).toEqual([
			'SHOP-1',
			'SHOP-2',
			'SHOP-3',
		]);
		expect(forest.body['tree'][0].taskKey).toMatch(/^SHOP-/);
		const single = await get('GET /tree', {}, { id: child });
		expect(single.body['rows'].map((row: { taskKey: string }) => row.taskKey)).toEqual(['SHOP-1', 'SHOP-2']);
		expect(single.body['tree'].taskKey).toBe('SHOP-1');
	});

	it('the global tree accordion rows carry taskKey', async () => {
		const answer = await h.call('GET /tree', { query: { allProjects: 'true' } });
		const rows = answer.body['projects'][0].rows as Array<{ taskKey: string }>;
		expect(rows.map(row => row.taskKey).sort()).toEqual(['SHOP-1', 'SHOP-2', 'SHOP-3']);
	});

	it('the board cards carry taskKey and the unlisted-status warning names the key', async () => {
		const answer = await get('GET /tasks/board');
		const cards = answer.body['columns'].flatMap((column: { cards: Array<{ taskKey: string }> }) => column.cards);
		expect(cards.map((card: { taskKey: string }) => card.taskKey).sort()).toEqual(['SHOP-1', 'SHOP-2', 'SHOP-3']);
		expect(cards.map((card: { id: string }) => card.id)).toContain(root);

		// A status the config no longer lists puts the task off the board: the warning names it.
		const moved = await h.call('POST /tasks/:id/status', {
			params: { id: root },
			query: { project },
			body: { status: 'in-progress' },
		});
		expect(moved.status).toBe(200);
		const configFile = path.join(projectToolDir(h.world.registryDir, project, 'task', 'config'), 'config.yml');
		fs.writeFileSync(configFile, ['statuses:', '  - backlog', '  - name: done', '    terminal: true', ''].join('\n'));
		const after = await get('GET /tasks/board');
		expect(JSON.stringify(after.body)).toContain('SHOP-1 (in-progress)');
		expect(JSON.stringify(after.body)).not.toContain(`${root} (in-progress)`);
	});

	it('the activity feed names a linked task by key', async () => {
		const answer = await get('GET /tasks/:id/activity', { id: child });
		const texts = strings(answer.body['rows']);
		expect(texts.some(text => text.includes('SHOP-3'))).toBe(true);
		expect(texts.some(text => text.includes(blocker))).toBe(false);
	});

	it('the confirmation of a creation names the key', async () => {
		const answer = await h.call('POST /tasks', { query: { project }, body: { description: 'Fourth' } });
		expect(answer.body['message']).toMatch(/^Created task SHOP-4: /);
		expect(answer.body['href']).toContain(answer.body['task'].id);
	});

	it('the delete preview rows carry taskKey', async () => {
		const answer = await h.call('POST /tasks/deletion-plans', { query: { project }, body: { ids: root } });
		expect(answer.status).toBe(200);
		expect(answer.body['tasks'].map((row: { taskKey: string }) => row.taskKey)).toEqual(['SHOP-1']);
	});
});
