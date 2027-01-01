import { listActionable } from './actionableTasks.js';
import { listForest, listTasks } from './listTasks.js';
import { createTestContext, type TestContext } from '../../testing/testHelpers.js';

describe('listTasks labels', () => {
	let t: TestContext;
	beforeEach(() => {
		t = createTestContext();
	});
	afterEach(() => t.cleanup());

	async function add(title: string, labels: string[] = [], status = 'backlog'): Promise<string> {
		const task = await t.ctx.store.create({ title, status });
		for (const label of labels) await t.ctx.store.addLabel(task.id, label);
		return task.id;
	}
	const ids = (rows: ReadonlyArray<{ id: string }>): string[] => rows.map(row => row.id).sort();

	it('every row has a labels array, empty without labels: plain, filtered, actionable, forest', async () => {
		await add('a');

		expect((await listTasks(t.ctx, {}))[0]!.labels).toEqual([]);
		expect((await listTasks(t.ctx, { limit: 1 }))[0]!.labels).toEqual([]);
		expect((await listActionable(t.ctx, {}))[0]!.labels).toEqual([]);
		expect((await listForest(t.ctx, {}))[0]).toMatchObject({ labels: [] });
	});

	it('labels keeps the tasks carrying ANY of them, exact names only', async () => {
		const ui = await add('ui', ['ui']);
		const bug = await add('bug', ['bug', 'x']);
		await add('other', ['UI']);
		await add('none');

		expect(ids(await listTasks(t.ctx, { labels: ['ui'] }))).toEqual([ui]);
		expect(ids(await listTasks(t.ctx, { labels: ['ui', 'bug'] }))).toEqual([ui, bug].sort());
		expect(await listTasks(t.ctx, { labels: ['absent'] })).toEqual([]);
	});

	it('combines with showAll and statuses, and the limit is cut after the filter', async () => {
		await add('first');
		const open = await add('open', ['ui']);
		const done = await add('done', ['ui'], 'done');

		expect(ids(await listTasks(t.ctx, { labels: ['ui'] }))).toEqual([open]);
		expect(ids(await listTasks(t.ctx, { labels: ['ui'], showAll: true }))).toEqual([open, done].sort());
		expect(ids(await listTasks(t.ctx, { labels: ['ui'], statuses: ['done'] }))).toEqual([done]);
		expect(ids(await listTasks(t.ctx, { labels: ['ui'], limit: 1 }))).toEqual([open]);
	});

	it('combines with available and the actionable and open views', async () => {
		await add('plain');
		const ui = await add('ui', ['ui']);

		expect(ids(await listTasks(t.ctx, { labels: ['ui'], available: true }))).toEqual([ui]);
		expect(ids(await listActionable(t.ctx, { labels: ['ui'], limit: 1 }))).toEqual([ui]);
		expect(ids(await listActionable(t.ctx, { labels: ['ui'], open: true }))).toEqual([ui]);
	});
});
