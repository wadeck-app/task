import { setup } from '../testing/routeHarness.js';
import type { Harness } from '../testing/routeHarness.js';

// `?formErrors=true`: a form keeps what was typed only when its action FAILS, so the refusal keeps its status (not the 200
// of `inlineErrors`) and says in `message`, the field the shell reads, the one line the view shows.
let h: Harness;
let project: string;

beforeEach(async () => {
	h = setup();
	project = await h.world.createProject('shop');
});

afterEach(() => h.world.cleanup());

describe('a refused create with ?formErrors=true', () => {
	it('keeps the error status and puts the displayable line in message', async () => {
		const answer = await h.call('POST /tasks', {
			query: { project, formErrors: 'true' },
			body: { description: '   ' },
		});

		expect(answer.status).toBe(400);
		expect(answer.body['message']).toBe('a title or a description is required, and neither may be blank');
	});

	it('adds the hint to message when it helps a form user', async () => {
		const answer = await h.call('POST /tasks', {
			query: { project, formErrors: 'true' },
			body: { description: 'x', parent: 'zzzz' },
		});

		expect(answer.status).toBe(404);
		expect(answer.body['message']).toContain(answer.body['error']);
		expect(answer.body['message']).toContain('zzzz');
	});

	it('changes nothing without the flag', async () => {
		const answer = await h.call('POST /tasks', { query: { project }, body: { description: '   ' } });

		expect(answer.status).toBe(400);
		expect(answer.body['message']).toBeUndefined();
	});
});
