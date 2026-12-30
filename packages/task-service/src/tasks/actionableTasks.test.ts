import { listActionable, WAITING_LABEL } from './actionableTasks.js';
import { createTestContext, type TestContext } from '../testing/testHelpers.js';

const NOW = new Date('2026-11-14T12:00:00.000Z');
const later = (ms: number): string => new Date(NOW.getTime() + ms).toISOString();

// What `task list --actionable` and `--open` answer: the same rule as `task next`, as a list.
describe('listActionable', () => {
	let t: TestContext;
	beforeEach(() => {
		t = createTestContext({ defaults: { priority: 'medium', leaseMinutes: 30 } });
	});
	afterEach(() => t.cleanup());

	async function add(title: string, priority?: string, status = 'backlog'): Promise<string> {
		const task = await t.ctx.store.create({ title, status, createdAt: '2026-01-01T00:00:00.000Z' });
		if (priority !== undefined) await t.ctx.store.setPriority!(task.id, priority);
		return task.id;
	}
	const hold = (id: string, claimedBy: string, leaseMs: number) =>
		t.ctx.store.claim!(id, { claimedBy, leaseUntil: later(leaseMs), now: later(Math.min(leaseMs, 0) - 3_600_000) });

	it('offers the open, free, unblocked tasks in the order of `task next`, each with an empty blockedBy', async () => {
		const low = await add('low', 'low');
		const urgent = await add('urgent', 'urgent');
		await add('finished', 'urgent', 'done');

		const rows = await listActionable(t.ctx, { now: NOW });

		expect(rows.map(row => row.id)).toEqual([urgent, low]);
		expect(rows[0]).toMatchObject({ title: 'urgent', status: 'backlog', blockedBy: [] });
		expect(rows[0]).not.toHaveProperty('claimedBy');
	});

	it('leaves out a task held by someone else under a live lease, keeps an expired lease, and says who holds it', async () => {
		const held = await add('held');
		await hold(held, 'w9', 600_000);
		const over = await add('expired');
		await hold(over, 'w8', -60_000);

		const rows = await listActionable(t.ctx, { now: NOW });

		expect(rows.map(row => row.id)).toEqual([over]);
		expect(rows[0]).not.toHaveProperty('claimedBy');
	});

	it('keeps the tasks the asking worker holds (claimedBy says so) and nobody else’s', async () => {
		const mine = await add('mine');
		await hold(mine, 'w1', 600_000);
		const theirs = await add('theirs');
		await hold(theirs, 'w2', 600_000);

		const asMe = await listActionable(t.ctx, { worker: 'w1', now: NOW });
		const anonymous = await listActionable(t.ctx, { now: NOW });

		expect(asMe.map(row => [row.id, row.claimedBy])).toEqual([[mine, 'w1']]);
		expect(anonymous).toEqual([]);
	});

	it('leaves out a task with an open blockedBy link, and offers it again when the blocker is closed', async () => {
		const blocker = await add('blocker');
		const blocked = await add('blocked');
		await t.ctx.store.addLink(blocked, 'blockedBy', blocker);

		expect((await listActionable(t.ctx, { now: NOW })).map(row => row.id)).toEqual([blocker]);

		await t.ctx.store.updateStatus(blocker, 'done');
		expect((await listActionable(t.ctx, { now: NOW })).map(row => row.id)).toEqual([blocked]);
	});

	it('leaves out a task parked with the waiting label, whatever its status', async () => {
		const free = await add('free');
		const parked = await add('parked', undefined, 'in-progress');
		await t.ctx.store.addLabel(parked, WAITING_LABEL);

		expect((await listActionable(t.ctx, { now: NOW })).map(row => row.id)).toEqual([free]);
	});

	it('cuts the limit after the exclusions, so three asked are three real ones', async () => {
		const blocker = await add('blocker', 'low');
		for (let n = 0; n < 2; n++) {
			const blocked = await add(`blocked ${n}`, 'urgent');
			await t.ctx.store.addLink(blocked, 'blockedBy', blocker);
		}
		const a = await add('a', 'high');

		const rows = await listActionable(t.ctx, { limit: 2, now: NOW });

		expect(rows.map(row => row.id)).toEqual([a, blocker]);
	});

	it('honours statuses and priorities, and answers an empty list when nothing is open', async () => {
		const wanted = await add('wanted', 'low', 'in-progress');
		await add('other', 'urgent');

		expect((await listActionable(t.ctx, { statuses: ['in-progress'], priorities: ['low'], now: NOW })).map(row => row.id)).toEqual([wanted]);
		await t.ctx.store.updateStatus(wanted, 'done');
		expect(await listActionable(t.ctx, { statuses: ['in-progress'], now: NOW })).toEqual([]);
	});

	it('the open view lists every non-terminal task: held, blocked and parked ones too, with claimedBy and blockedBy', async () => {
		const blocker = await add('blocker');
		const blocked = await add('blocked');
		await t.ctx.store.addLink(blocked, 'blockedBy', blocker);
		const held = await add('held');
		await hold(held, 'w9', 600_000);
		const parked = await add('parked');
		await t.ctx.store.addLabel(parked, WAITING_LABEL);
		await add('finished', undefined, 'done');

		const rows = await listActionable(t.ctx, { open: true, now: NOW });
		const byId = new Map(rows.map(row => [row.id, row]));

		expect([...byId.keys()].sort()).toEqual([blocker, blocked, held, parked].sort());
		expect(byId.get(blocked)?.blockedBy).toEqual([blocker]);
		expect(byId.get(held)?.claimedBy).toBe('w9');
		expect(byId.get(blocker)).not.toHaveProperty('claimedBy');
	});

	it('refuses a blank worker name with the fix', async () => {
		await expect(listActionable(t.ctx, { worker: '  ' })).rejects.toThrow(/as needs a name/);
	});
});
