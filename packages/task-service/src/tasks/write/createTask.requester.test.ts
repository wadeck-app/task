import { createTask, normalizeRequester, REQUESTER_MAX, REQUESTER_META_KEY } from './createTask.js';
import { InvalidTaskTextError } from '../../errors.js';
import { IdempotencyKeyReuseError } from '../../idempotency/idempotencyErrors.js';
import { createTestContext, type TestContext } from '../../testing/testHelpers.js';

const KEY = '3f2b6c1e-8d44-4f0a-9a57-0c1d2e3f4a5b';

describe('createTask with a requester', () => {
	let t: TestContext;
	beforeEach(() => {
		t = createTestContext();
	});
	afterEach(() => t.cleanup());

	it('stores the requester in the metadata key, trimmed, and carries it in onTaskCreated', async () => {
		const { task, events } = await createTask(t.ctx, { title: 'Please review', requester: '  factory-owner ' });

		expect(task.meta).toEqual({ [REQUESTER_META_KEY]: 'factory-owner' });
		expect((await t.ctx.store.get(task.id)).meta).toEqual({ requester: 'factory-owner' });
		expect(events).toHaveLength(1);
		expect(events[0]).toMatchObject({ name: 'onTaskCreated', payload: { taskId: task.id, requester: 'factory-owner' } });
	});

	it('without a requester nothing is stored and the payload has no requester key (never the OS user)', async () => {
		const { task, events } = await createTask(t.ctx, { title: 'No requester' });

		expect(task.meta).toBeUndefined();
		expect(events[0]?.payload).not.toHaveProperty('requester');
	});

	it('raises no onTaskMetaChanged for the requester: onTaskCreated is the only event', async () => {
		const { events } = await createTask(t.ctx, { title: 'One event', requester: 'a' });

		expect(events.map(event => event.name)).toEqual(['onTaskCreated']);
	});

	describe('validation (nothing is created for a refused requester)', () => {
		it.each([
			['empty', '', /requester is empty/],
			['blank', '   ', /requester is empty/],
			['too long', 'x'.repeat(REQUESTER_MAX + 1), /maximum is 80/],
			['a control character', 'a\nb', /control character/],
			['a tab', 'a\tb', /control character/],
			['DEL', 'a\u007fb', /control character/],
		])('refuses %s with a message and the fix', async (_name, requester, message) => {
			await expect(createTask(t.ctx, { title: 'x', requester })).rejects.toThrow(InvalidTaskTextError);
			await expect(createTask(t.ctx, { title: 'x', requester })).rejects.toThrow(message);
			expect(await t.ctx.store.list()).toHaveLength(0);
		});

		it('names the fix in the hint', () => {
			try {
				normalizeRequester('');
				throw new Error('should have thrown');
			} catch (error) {
				expect((error as InvalidTaskTextError).hint).toContain('--requester');
			}
		});

		it('accepts exactly the maximum length', async () => {
			const requester = 'x'.repeat(REQUESTER_MAX);

			const { task } = await createTask(t.ctx, { title: 'edge', requester });

			expect(task.meta?.[REQUESTER_META_KEY]).toBe(requester);
		});
	});

	describe('with an idempotency key', () => {
		it('the same key with the same requester answers the first task, no second event', async () => {
			const first = await createTask(t.ctx, { title: 'Retry' , requester: 'a' }, { idempotencyKey: KEY });
			const second = await createTask(t.ctx, { title: 'Retry', requester: 'a' }, { idempotencyKey: KEY });

			expect(second).toMatchObject({ duplicate: true, events: [], task: { id: first.task.id } });
			expect(await t.ctx.store.list()).toHaveLength(1);
		});

		it('the same key with another requester is another create: refused, never answered with the first task', async () => {
			await createTask(t.ctx, { title: 'Retry', requester: 'a' }, { idempotencyKey: KEY });

			await expect(createTask(t.ctx, { title: 'Retry', requester: 'b' }, { idempotencyKey: KEY })).rejects.toThrow(
				IdempotencyKeyReuseError
			);
			expect(await t.ctx.store.list()).toHaveLength(1);
		});

		it('a key first used without a requester is not the same create as one with a requester', async () => {
			await createTask(t.ctx, { title: 'Retry' }, { idempotencyKey: KEY });

			await expect(createTask(t.ctx, { title: 'Retry', requester: 'a' }, { idempotencyKey: KEY })).rejects.toThrow(
				IdempotencyKeyReuseError
			);
		});

		it('a repeat completes a requester whose write failed after the create (the task exists: no second task)', async () => {
			const realSetMeta = t.ctx.store.setMeta.bind(t.ctx.store);
			let failures = 1;
			t.ctx.store.setMeta = (...args: Parameters<typeof realSetMeta>) => {
				if (failures-- > 0) return Promise.reject(new Error('disk full'));
				return realSetMeta(...args);
			};

			await expect(createTask(t.ctx, { title: 'Half', requester: 'a' }, { idempotencyKey: KEY })).rejects.toThrow(
				/was created but its requester could not be stored: disk full/
			);
			const [only] = await t.ctx.store.list();
			expect(only).toBeDefined();

			const repeat = await createTask(t.ctx, { title: 'Half', requester: 'a' }, { idempotencyKey: KEY });

			expect(repeat.duplicate).toBe(true);
			expect(repeat.task.meta).toEqual({ requester: 'a' });
			// the first attempt never raised its event: the repair does
			expect(repeat.events.map(event => event.name)).toEqual(['onTaskCreated']);
			expect(await t.ctx.store.list()).toHaveLength(1);
		});
	});

	it('a failed requester write names the task and the set-meta fix', async () => {
		t.ctx.store.setMeta = () => Promise.reject(new Error('read-only'));

		const failure = await createTask(t.ctx, { title: 'Half', requester: 'a' }).catch((error: unknown) => error);

		expect(failure).toBeInstanceOf(InvalidTaskTextError);
		expect((failure as InvalidTaskTextError).message).toMatch(/task \S+ was created but its requester could not be stored: read-only/);
		expect((failure as InvalidTaskTextError).hint).toContain('task set-meta');
	});
});
