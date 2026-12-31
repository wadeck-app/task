// `statusSince` of a summary on GitHub (decision D23): the instant the issue was CLOSED, from `closed_at`; an open issue has none (GitHub
// does not tell when a label status was set, and `updated_at` moves with every edit, so it is not used).
import { FakeGitHub } from '../fake/fakeGitHub.testkit.js';
import { WRITE_STATUS_MAP, WRITE_STATUSES, makeGitHubBackend } from './githubBackend.testkit.js';
import type { TestBackend } from './githubBackend.testkit.js';

let fake: FakeGitHub;
let t: TestBackend;

beforeEach(async () => {
	fake = await FakeGitHub.start({ repo: 'acme/shop' });
	t = makeGitHubBackend(fake, { statuses: WRITE_STATUSES, options: { statusMap: WRITE_STATUS_MAP } });
});
afterEach(async () => {
	await fake.stop();
});

describe('statusSince on GitHub', () => {
	it('a closed issue carries its closing instant, an open one carries none', async () => {
		const open = fake.addIssue({ title: 'still open' });
		const closed = fake.addIssue({ title: 'finished' });
		await t.backend.updateStatus(String(closed), 'done');

		const listed = await t.backend.list();

		const byId = new Map(listed.map(summary => [summary.id, summary]));
		expect(byId.get(String(open))).not.toHaveProperty('statusSince');
		const closedAt = fake.issues.get(closed)!.closedAt;
		expect(closedAt).not.toBeNull();
		expect(byId.get(String(closed))!.statusSince).toBe(new Date(closedAt!).toISOString());
	});
});

// `type` of a summary (the board's `type` sort reads the list only): from the labels and the native type of the SAME payload, no request
// per task.
describe('type in the list of GitHub', () => {
	it('a row carries its type label, none when the issue has no type, and a list never fails on two type labels', async () => {
		const typed = fake.addIssue({ title: 'typed', labels: ['type:bug'] });
		const plain = fake.addIssue({ title: 'plain' });
		const twice = fake.addIssue({ title: 'two', labels: ['type:bug', 'type:feature'] });

		const listed = await t.backend.list();

		const byId = new Map(listed.map(summary => [summary.id, summary]));
		expect(byId.get(String(typed))!.type).toBe('bug');
		expect(byId.get(String(plain))).not.toHaveProperty('type');
		expect(byId.get(String(twice))).not.toHaveProperty('type');
	});
});
