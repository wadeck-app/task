import { setup } from '../testing/routeHarness.js';
import type { Harness } from '../testing/routeHarness.js';

// The deprecated `strategy:` key is a real condition a web user must be told about: the views show `readNotices`.
const DEPRECATED = 'strategy:\n    type: local\n';

let h: Harness;
let project: string;

beforeEach(async () => {
	h = setup();
	project = await h.world.createProject('shop', { configYml: DEPRECATED });
});

afterEach(() => h.world.cleanup());

const deprecation = (answer: { body: Record<string, unknown> }): string[] =>
	((answer.body['readNotices'] as string[] | undefined) ?? []).filter(text => text.includes('"strategy:" is deprecated'));

describe('config deprecations in readNotices', () => {
	it('are in a read answer, once, with the file and the fix', async () => {
		const answer = await h.call('GET /tasks', { query: { project } });

		expect(deprecation(answer)).toHaveLength(1);
		expect(deprecation(answer)[0]).toContain('config.yml');
		expect(deprecation(answer)[0]).toContain('Fix:');
	});

	it('are in the answer of a write', async () => {
		const answer = await h.call('POST /tasks', { query: { project }, body: { title: 'Alpha' } });

		expect(deprecation(answer)).toHaveLength(1);
	});

	it.each(['GET /tasks', 'GET /tree', 'GET /types'])('%s across projects names the project', async route => {
		await h.world.createProject('other');

		const answer = await h.call(route, { query: { allProjects: 'true' } });

		expect(deprecation(answer)).toHaveLength(1);
		expect(deprecation(answer)[0]).toMatch(/^shop: /);
	});

	it('are absent for a config without any', async () => {
		const clean = await h.world.createProject('clean');

		const answer = await h.call('GET /tasks', { query: { project: clean } });

		expect(answer.body['readNotices']).toBeUndefined();
	});
});
