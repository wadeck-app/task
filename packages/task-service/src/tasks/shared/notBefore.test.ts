import { InvalidTaskTextError } from '../../errors.js';
import { listActionable } from '../read/actionableTasks.js';
import { nextTask } from '../assignment/nextTask.js';
import { isBeforeNotBefore, normalizeNotBefore, NOT_BEFORE_META_KEY } from './notBefore.js';
import { setMeta, unsetMeta } from '../write/taskFields.js';
import { createTestContext, type TestContext } from '../../testing/testHelpers.js';

const NOW = new Date('2026-12-20T12:00:00.000Z');

describe('normalizeNotBefore', () => {
	it('turns an instant with a zone into UTC ISO text', () => {
		expect(normalizeNotBefore('2026-12-20T15:40Z')).toBe('2026-12-20T15:40:00.000Z');
		expect(normalizeNotBefore(' 2026-12-20T16:40:00+01:00 ')).toBe('2026-12-20T15:40:00.000Z');
	});

	it.each(['', '  ', '2026-12-20', '2026-12-20T15:40', 'tomorrow', '2026-13-40T00:00Z'])(
		'refuses %j with the fix',
		raw => {
			expect(() => normalizeNotBefore(raw)).toThrow(InvalidTaskTextError);
		}
	);
});

describe('isBeforeNotBefore', () => {
	it('is false without a date, true before it and false from it on', () => {
		expect(isBeforeNotBefore(undefined, NOW)).toBe(false);
		expect(isBeforeNotBefore({ other: 'x' }, NOW)).toBe(false);
		expect(isBeforeNotBefore({ [NOT_BEFORE_META_KEY]: '2026-12-20T12:00:01.000Z' }, NOW)).toBe(true);
		expect(isBeforeNotBefore({ [NOT_BEFORE_META_KEY]: '2026-12-20T12:00:00.000Z' }, NOW)).toBe(false);
	});

	it('treats a stored value that is not an instant as "not yet" (never offered, never silently ignored)', () => {
		expect(isBeforeNotBefore({ [NOT_BEFORE_META_KEY]: 'soon' }, NOW)).toBe(true);
	});
});

describe('the not-before date in next and the actionable list', () => {
	let t: TestContext;
	beforeEach(() => {
		t = createTestContext({ defaults: { priority: 'medium', leaseMinutes: 30 } });
	});
	afterEach(() => t.cleanup());

	async function add(title: string, createdAt: string): Promise<string> {
		return (await t.ctx.store.create({ title, status: 'backlog', createdAt })).id;
	}

	it('set-meta validates and normalises the date, and refuses a bad one before writing', async () => {
		const id = await add('dated', '2026-01-01T00:00:00.000Z');
		const result = await setMeta(t.ctx, { id, key: NOT_BEFORE_META_KEY, value: '2026-12-20T16:40:00+01:00' });
		expect(result.task.meta).toMatchObject({ [NOT_BEFORE_META_KEY]: '2026-12-20T15:40:00.000Z' });
		expect(result.events[0]!.payload).toMatchObject({ newValue: '2026-12-20T15:40:00.000Z' });
		await expect(setMeta(t.ctx, { id, key: NOT_BEFORE_META_KEY, value: 'tomorrow' })).rejects.toThrow(
			InvalidTaskTextError
		);
		expect((await t.ctx.store.get(id)).meta).toMatchObject({ [NOT_BEFORE_META_KEY]: '2026-12-20T15:40:00.000Z' });
	});

	it('next skips a task dated in the future, counts it, and offers it from its date on', async () => {
		const dated = await add('dated', '2026-01-01T00:00:00.000Z');
		const plain = await add('plain', '2026-02-01T00:00:00.000Z');
		await setMeta(t.ctx, { id: dated, key: NOT_BEFORE_META_KEY, value: '2026-12-20T15:40Z' });

		const before = await nextTask(t.ctx, { claimedBy: 'w1', now: NOW });
		expect(before.claim!.task.id).toBe(plain);
		expect(before.skippedNotBefore).toBe(1);
		await t.ctx.store.release!(plain, {});

		const after = await nextTask(t.ctx, { claimedBy: 'w1', now: new Date('2026-12-20T15:40:00.000Z') });
		expect(after.claim!.task.id).toBe(dated);
		expect(after.skippedNotBefore).toBeUndefined();
	});

	it('says nothing is available, with the count, when only dated tasks are left', async () => {
		const dated = await add('dated', '2026-01-01T00:00:00.000Z');
		await setMeta(t.ctx, { id: dated, key: NOT_BEFORE_META_KEY, value: '2026-12-20T15:40Z' });
		const result = await nextTask(t.ctx, { claimedBy: 'w1', now: NOW });
		expect(result.claim).toBeUndefined();
		expect(result.skippedNotBefore).toBe(1);
	});

	it('the actionable list leaves it out, the open view keeps it with its date', async () => {
		const dated = await add('dated', '2026-01-01T00:00:00.000Z');
		const plain = await add('plain', '2026-02-01T00:00:00.000Z');
		await setMeta(t.ctx, { id: dated, key: NOT_BEFORE_META_KEY, value: '2026-12-20T15:40Z' });

		const actionable = await listActionable(t.ctx, { now: NOW });
		expect(actionable.map(row => row.id)).toEqual([plain]);

		const open = await listActionable(t.ctx, { open: true, now: NOW });
		expect(open.find(row => row.id === dated)).toMatchObject({ notBefore: '2026-12-20T15:40:00.000Z' });
		expect(open.find(row => row.id === plain)).not.toHaveProperty('notBefore');

		await unsetMeta(t.ctx, { id: dated, key: NOT_BEFORE_META_KEY });
		expect((await listActionable(t.ctx, { now: NOW })).map(row => row.id).sort()).toEqual([dated, plain].sort());
	});
});
