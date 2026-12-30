import { setup } from '../testing/routeHarness.js';
import type { Harness } from '../testing/routeHarness.js';

// A refused claim is shown by the task page: its next step names the page's controls, never a CLI flag.
let h: Harness;
let project: string;
let id: string;

beforeEach(async () => {
	h = setup();
	project = await h.world.createProject('shop');
	const created = await h.call('POST /tasks', { query: { project }, body: { title: 'x' } });
	id = created.body['taskId'] as string;
	await h.call('POST /tasks/:id/claim', { query: { project }, params: { id }, body: { claimedBy: 'ann' } });
});

afterEach(() => h.world.cleanup());

const claim = (body: Record<string, unknown>) =>
	h.call('POST /tasks/:id/claim', { query: { project, formErrors: 'true' }, params: { id }, body });

describe('a refused claim', () => {
	it('of a task held by someone else points to "Take over"', async () => {
		const answer = await claim({ claimedBy: 'bob' });

		expect(answer.status).toBe(409);
		expect(answer.body['message']).toContain('claimed by "ann"');
		expect(answer.body['message']).toContain('Use "Take over"');
		expect(answer.body['message']).not.toContain('--');
	});

	it('of one\'s own task points to "Renew the lease"', async () => {
		const answer = await claim({ claimedBy: 'ann' });

		expect(answer.body['message']).toContain('Use "Renew the lease"');
		expect(answer.body['message']).not.toContain('--');
	});
});
