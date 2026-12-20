// GET /projects answers the scope of the requests of a view as parameters too (the typed sources encode each value themselves).
import { setup, STATUSES_YML } from '../testing/routeHarness.js';
import type { Harness } from '../testing/routeHarness.js';

let h: Harness;

beforeEach(() => {
	h = setup();
});
afterEach(() => h.world.cleanup());

const NONE = { project: '', showAll: '', parent: '', id: '', allProjects: '', blank: '' };

describe('GET /projects: scope and projectScope', () => {
	it('a selected project: its id and the filters of the page, nothing else', async () => {
		const project = await h.world.createProject('alpha', { configYml: STATUSES_YML });

		const { body } = await h.call('GET /projects', { query: { project, showAll: 'true', parent: 'p 1' } });

		const expected = { ...NONE, project: body['projects'][0].id, showAll: 'true', parent: 'p 1' };
		expect(body['projectScope']).toEqual(expected);
		expect(body['scope']).toEqual(expected);
	});

	it('several projects and none chosen: the global scope keeps showAll, the project scope is blank', async () => {
		await h.world.createProject('alpha', { configYml: STATUSES_YML });
		await h.world.createProject('beta', { configYml: STATUSES_YML });

		const { body } = await h.call('GET /projects', { query: { showAll: 'true' } });

		expect(body['scope']).toEqual({ ...NONE, allProjects: 'true', showAll: 'true' });
		expect(body['projectScope']).toEqual({ ...NONE, blank: 'true' });
	});

	it('an unknown project: both scopes ask for the empty answer', async () => {
		await h.world.createProject('alpha', { configYml: STATUSES_YML });

		const { body } = await h.call('GET /projects', { query: { project: 'nope' } });

		expect(body['scope']).toEqual({ ...NONE, blank: 'true' });
		expect(body['projectScope']).toEqual({ ...NONE, blank: 'true' });
	});
});
