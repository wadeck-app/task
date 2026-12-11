import * as fs from 'node:fs';
import * as path from 'node:path';

import { createTask } from './createTask.js';
import {
	IdempotencyKeyReuseError,
	IdempotencyUncertainError,
	InvalidIdempotencyKeyError,
} from '../idempotency/idempotencyErrors.js';
import { JOURNAL_FILE } from '../idempotency/idempotencyJournal.js';
import { describeError } from '../describeError.js';
import { createTestContext, type TestContext } from '../testing/testHelpers.js';

const KEY = '3f2b6c1e-8d44-4f0a-9a57-0c1d2e3f4a5b';

describe('createTask with an idempotency key (a direct project: the journal of the project)', () => {
	let t: TestContext;
	beforeEach(() => {
		t = createTestContext();
	});
	afterEach(() => t.cleanup());
	const journalFile = (): string => path.join(t.rootDir, 'data', JOURNAL_FILE);

	it('creates once with its event, then answers the same task flagged duplicate, with no event and no second task', async () => {
		const first = await createTask(t.ctx, { title: 'Retry me' }, { idempotencyKey: KEY });
		const second = await createTask(t.ctx, { title: 'Retry me' }, { idempotencyKey: KEY });

		expect(first.duplicate).toBe(false);
		expect(first.events.map(event => event.name)).toEqual(['onTaskCreated']);
		expect(second.duplicate).toBe(true);
		expect(second.events).toEqual([]);
		expect(second.task.id).toBe(first.task.id);
		expect(await t.ctx.store.list()).toHaveLength(1);
	});

	it('answers the same task from another process (a new context on the same data folder)', async () => {
		const first = await createTask(t.ctx, { title: 'Retry me' }, { idempotencyKey: KEY });

		const otherProcess = { ...t.ctx };
		const again = await createTask(otherProcess, { title: 'Retry me' }, { idempotencyKey: KEY });

		expect(again).toMatchObject({ duplicate: true, task: { id: first.task.id } });
	});

	it('a record from a duplicate carries no revision, like any answer of a use case', async () => {
		await createTask(t.ctx, { title: 'Retry me' }, { idempotencyKey: KEY });

		const again = await createTask(t.ctx, { title: 'Retry me' }, { idempotencyKey: KEY });

		expect(again.task).not.toHaveProperty('revision');
	});

	it('is a different request when the parent differs, or when the text is split the same way from the other field', async () => {
		const parent = await createTask(t.ctx, { title: 'Parent' });
		await createTask(t.ctx, { title: 'Child' }, { idempotencyKey: KEY });

		await expect(
			createTask(t.ctx, { title: 'Child', parent: parent.task.id }, { idempotencyKey: KEY })
		).rejects.toThrow(IdempotencyKeyReuseError);
		// the same text given as a description alone is the same task: the comparison is on what is stored
		await expect(createTask(t.ctx, { description: 'Child' }, { idempotencyKey: KEY })).resolves.toMatchObject({
			duplicate: true,
		});
	});

	it('refuses the same key with another text, creates nothing, and tells the caller to use a new key', async () => {
		await createTask(t.ctx, { title: 'First' }, { idempotencyKey: KEY });

		const failure = await createTask(t.ctx, { title: 'Second' }, { idempotencyKey: KEY }).catch(
			(error: unknown) => error
		);

		expect(failure).toBeInstanceOf(IdempotencyKeyReuseError);
		expect(describeError(failure)).toMatchObject({
			kind: 'invalid',
			hint: expect.stringContaining('NEW key') as unknown,
		});
		expect(await t.ctx.store.list()).toHaveLength(1);
	});

	it('refuses a key that breaks the rules before touching anything, with the rule as the hint', async () => {
		const failure = await createTask(t.ctx, { title: 'x' }, { idempotencyKey: 'short' }).catch(
			(error: unknown) => error
		);

		expect(failure).toBeInstanceOf(InvalidIdempotencyKeyError);
		expect(describeError(failure)).toMatchObject({
			kind: 'invalid',
			hint: expect.stringContaining('UUID') as unknown,
		});
		expect(await t.ctx.store.list()).toHaveLength(0);
		expect(fs.existsSync(journalFile())).toBe(false);
	});

	it('answers an attempt left in doubt as a conflict naming the check, and creates nothing', async () => {
		await createTask(t.ctx, { title: 'Retry me' }, { idempotencyKey: KEY });
		const journal = JSON.parse(fs.readFileSync(journalFile(), 'utf8')) as {
			entries: Record<string, { state: string; taskId?: string }>;
		};
		journal.entries[KEY]!.state = 'creating';
		delete journal.entries[KEY]!.taskId;
		fs.writeFileSync(journalFile(), JSON.stringify(journal));

		const failure = await createTask(t.ctx, { title: 'Retry me' }, { idempotencyKey: KEY }).catch(
			(error: unknown) => error
		);

		expect(failure).toBeInstanceOf(IdempotencyUncertainError);
		expect(describeError(failure)).toMatchObject({
			kind: 'conflict',
			hint: expect.stringContaining('task list --fresh') as unknown,
		});
		expect(await t.ctx.store.list()).toHaveLength(1);
	});

	it('makes the task again, and says so, when the first one was deleted', async () => {
		const first = await createTask(t.ctx, { title: 'Retry me' }, { idempotencyKey: KEY });
		await t.ctx.store.deleteTask(first.task.id);

		const again = await createTask(t.ctx, { title: 'Retry me' }, { idempotencyKey: KEY });

		expect(again).toMatchObject({ duplicate: false, recreated: true });
		expect(again.task.id).not.toBe(first.task.id);
		expect(again.events.map(event => event.name)).toEqual(['onTaskCreated']);
	});

	it('leaves a keyless create exactly as it was: no journal file, no duplicate field', async () => {
		const result = await createTask(t.ctx, { title: 'Plain' });

		expect(result).not.toHaveProperty('duplicate');
		expect(fs.existsSync(journalFile())).toBe(false);
	});

	it('refuses a damaged journal naming the file, and creates nothing', async () => {
		fs.writeFileSync(journalFile(), '{ broken');

		const failure = await createTask(t.ctx, { title: 'x' }, { idempotencyKey: KEY }).catch(
			(error: unknown) => error
		);

		expect((failure as Error).message).toContain('is damaged');
		expect(describeError(failure).kind).toBe('internal');
		expect(await t.ctx.store.list()).toHaveLength(0);
	});
});

describe('createTask with a key over a remote store', () => {
	it('hands the key to the store of a remote project (the serving machine keeps the journal) and keeps none itself', async () => {
		const t = createTestContext();
		try {
			const calls: Array<{ title: string; key: string }> = [];
			const store = Object.create(t.ctx.store) as typeof t.ctx.store & { kind: string };
			Object.defineProperty(store, 'kind', { value: 'remote' });
			(store as { createKeyed?: unknown }).createKeyed = (input: { title: string }, key: string) => {
				calls.push({ title: input.title, key });
				return t.ctx.store
					.create({ ...input, status: 'backlog' })
					.then(task => ({ task, duplicate: calls.length > 1 }));
			};
			const ctx = { ...t.ctx, store };

			const first = await createTask(ctx, { title: 'Remote' }, { idempotencyKey: KEY });
			const second = await createTask(ctx, { title: 'Remote' }, { idempotencyKey: KEY });

			expect(calls).toEqual([
				{ title: 'Remote', key: KEY },
				{ title: 'Remote', key: KEY },
			]);
			expect(first).toMatchObject({ duplicate: false });
			expect(first.events.map(event => event.name)).toEqual(['onTaskCreated']);
			expect(second).toMatchObject({ duplicate: true, events: [] });
			expect(fs.existsSync(path.join(t.rootDir, 'data', JOURNAL_FILE))).toBe(false);
		} finally {
			t.cleanup();
		}
	});
});
