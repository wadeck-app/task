// TASK-112: the repeat of a keyed create whose attachments step failed attaches what is missing.
import * as fs from 'node:fs';
import * as path from 'node:path';

import { createTestContext, type TestContext } from '../../testing/testHelpers.js';
import { CreatedTaskIncompleteError, createTask } from './createTask.js';
import { attachFiles, attachmentViews } from './taskAttachments.js';

const KEY = '3f2b6c1e-8d44-4f0a-9a57-0c1d2e3f4a5b';
const image = (name: string, ...bytes: number[]) => ({ name, mimeType: 'image/png', bytes: new Uint8Array(bytes) });
const FILES = [image('a.png', 1), image('b.png', 2, 2)];

describe('repeat of a keyed create with files (local storage)', () => {
	let t: TestContext;
	beforeEach(() => {
		t = createTestContext();
	});
	afterEach(() => t.cleanup());

	// A plain file where the attachments folder goes: the task is stored, its files are not.
	const block = (): (() => void) => {
		const folder = path.join(t.ctx.storage.dataDir, 'attachments');
		fs.writeFileSync(folder, 'in the way');
		return () => fs.rmSync(folder);
	};
	const create = (files = FILES) => createTask(t.ctx, { title: 'a', attachments: files }, { idempotencyKey: KEY });
	const failure = async (): Promise<CreatedTaskIncompleteError> => {
		const error = await create().catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(CreatedTaskIncompleteError);
		return error as CreatedTaskIncompleteError;
	};
	const failFirst = async (): Promise<string> => {
		const unblock = block();
		const { taskId } = await failure();
		unblock();
		return taskId;
	};
	const names = async (): Promise<string[]> => {
		const [task] = await t.ctx.store.list();
		return ((await t.ctx.store.get(task!.id)).attachments ?? []).map(a => a.name);
	};

	it('attaches the files the first attempt did not store, and only once', async () => {
		const id = await failFirst();

		const second = await create();
		const third = await create();

		expect(second).toMatchObject({ duplicate: true, task: { id }, events: [] });
		expect(attachmentViews(t.ctx, second.task).map(a => [...fs.readFileSync(a.path!)])).toEqual([[1], [2, 2]]);
		expect(third.task.attachments).toHaveLength(2);
		expect(await names()).toEqual(['a.png', 'b.png']);
	});

	it('compares by content: a file attached by hand under another alt is not attached again', async () => {
		const id = await failFirst();
		await attachFiles(t.ctx, { id, attachments: [{ ...FILES[0]!, alt: 'by hand' }] });

		await create();

		expect(await names()).toEqual(['a.png', 'b.png']);
	});

	it('two files with the same content are both kept', async () => {
		const files = [image('a.png', 1), image('copy.png', 1)];
		const unblock = block();
		await create(files).catch(() => undefined);
		unblock();

		await create(files);
		await create(files);

		expect(await names()).toEqual(['a.png', 'copy.png']);
	});

	it('two repeats at once attach each file once', async () => {
		await failFirst();

		await Promise.all([create(), create()]);

		expect(await names()).toEqual(['a.png', 'b.png']);
	});

	it('fails loudly, naming task attach, while the files still cannot be stored', async () => {
		block();
		await failure();

		const error = await failure();

		expect(error.hint).toContain(`task attach ${error.taskId}`);
	});

	it('does not add a second copy when a stored file is gone: fails naming the fix', async () => {
		const first = await create();
		fs.rmSync(attachmentViews(t.ctx, first.task)[0]!.path!);

		const error = await failure();

		expect(error.message).toContain('a.png');
		expect(error.hint).toContain(`task attach ${first.task.id}`);
		expect(await names()).toEqual(['a.png', 'b.png']);
	});
});
