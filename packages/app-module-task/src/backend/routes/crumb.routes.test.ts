import { setup, STATUSES_YML } from '../testing/routeHarness.js';
import type { Harness } from '../testing/routeHarness.js';

// The names of the breadcrumb (manifest `crumb`): the shell reads them at each page change and keeps the value of the address
// when the read fails, so a failure is a plain HTTP error and never an invented name.

let h: Harness;

beforeEach(() => {
	h = setup();
});

afterEach(() => {
	h.world.cleanup();
});

async function create(project: string): Promise<string> {
	const answer = await h.call('POST /tasks', { query: { project }, body: { description: 'Root task' } });
	expect(answer.status).toBe(201);
	return answer.body['task'].id as string;
}

const projectName = (project: string) => h.call('GET /tasks/p/:project/name', { params: { project } });
const taskKey = (project: string, id: string) => h.call('GET /tasks/p/:project/:id/key', { params: { project, id } });

describe('GET /tasks/p/:project/name', () => {
	it('answers the registry name of the project of the address', async () => {
		const project = await h.world.createProject('shop', { configYml: STATUSES_YML });
		expect(await projectName(project)).toEqual({ status: 200, body: { name: 'shop' } });
	});

	it('still names a project whose config is broken (its pages explain the problem)', async () => {
		const project = await h.world.createProject('broken', { configYml: 'unknownKey: true\n' });
		expect(await projectName(project)).toEqual({ status: 200, body: { name: 'broken' } });
	});

	it('is a 404 for an unknown project: no name is made up', async () => {
		await h.world.createProject('shop', { configYml: STATUSES_YML });
		const answer = await projectName('deadbeef');
		expect(answer.status).toBe(404);
		expect(answer.body).not.toHaveProperty('name');
	});
});

describe('GET /tasks/p/:project/:id/key', () => {
	it('answers the task key of a keyed project', async () => {
		const project = await h.world.createProject('shop', { configYml: STATUSES_YML, key: 'SHOP' });
		const id = await create(project);
		expect(await taskKey(project, id)).toEqual({ status: 200, body: { taskKey: 'SHOP-1' } });
	});

	it('answers the id in a project without a key', async () => {
		const project = await h.world.createProject('shop', { configYml: STATUSES_YML });
		const id = await create(project);
		expect(await taskKey(project, id)).toEqual({ status: 200, body: { taskKey: id } });
	});

	it('is a 404 for an unknown task', async () => {
		const project = await h.world.createProject('shop', { configYml: STATUSES_YML, key: 'SHOP' });
		const answer = await taskKey(project, 'nothere1');
		expect(answer.status).toBe(404);
		expect(answer.body).not.toHaveProperty('taskKey');
	});
});
