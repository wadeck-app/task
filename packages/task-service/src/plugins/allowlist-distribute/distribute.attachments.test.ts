// Files on a distributed project: the message declares them, each node's actor copies them, the sender reads them back.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WriteOutcomeUnknownError, parseActorCommand } from '@wadeck-app/task-core';

import { fingerprintOf } from '../../idempotency/idempotentCreate.js';
import { IdempotencyJournal } from '../../idempotency/idempotencyJournal.js';
import { addComment } from '../../tasks/write/comments.js';
import { createTask } from '../../tasks/write/createTask.js';
import { executeDelete, planDelete } from '../../tasks/write/deleteTasks.js';
import { attachFiles, attachmentViews } from '../../tasks/write/taskAttachments.js';
import { DISTRIBUTED, createDistributionSandbox } from '../../testing/distributionSandbox.js';
import type { DistributionSandbox } from '../../testing/distributionSandbox.js';

let box: DistributionSandbox;
beforeEach(async () => {
	box = createDistributionSandbox();
	await box.project('demo', DISTRIBUTED);
});
afterEach(async () => box.cleanup());

const image = (name: string, alt?: string) => ({
	name,
	mimeType: 'image/png',
	bytes: new Uint8Array([1, 2, 3, name.length]),
	...(alt === undefined ? {} : { alt }),
});
const operations = (): string[] => box.network.sent.map(m => parseActorCommand(m.command)!.operation);
const stored = (ctx: ReturnType<DistributionSandbox['open']>, task: Parameters<typeof attachmentViews>[1]) =>
	attachmentViews(ctx, task).map(a => [a.name, a.alt, [...fs.readFileSync(a.path!)]]);

describe('files on a distributed project', () => {
	it('attach: one message, the task of this node shows each file with its bytes', async () => {
		const ctx = box.open('demo');
		const id = (await createTask(ctx, { title: 'a' })).task.id;
		const { task } = await attachFiles(ctx, { id, attachments: [image('a.png', 'the / alt'), image('bb.png')] });
		expect(stored(ctx, task)).toEqual([
			['a.png', 'the / alt', [1, 2, 3, 5]],
			['bb.png', 'bb.png', [1, 2, 3, 6]],
		]);
		expect(operations()).toEqual(['create', 'addAttachments']);
	});

	it('new with files is one message', async () => {
		const ctx = box.open('demo');
		const { task } = await createTask(ctx, { title: 'a', attachments: [image('a.png', 'shot')] });
		expect(stored(ctx, task)).toEqual([['a.png', 'shot', [1, 2, 3, 5]]]);
		expect(operations()).toEqual(['create']);
	});

	it('comment with files answers where each one is on this machine', async () => {
		const ctx = box.open('demo');
		const id = (await createTask(ctx, { title: 'a' })).task.id;
		const result = await addComment(ctx, { id, text: 'see', attachments: [image('a.png')] });
		expect(result.attachments!.map(a => [a.name, [...fs.readFileSync(a.url)]])).toEqual([['a.png', [1, 2, 3, 5]]]);
		expect((await ctx.store.get(id)).attachments![0]!.commentId).toBe(result.comment.id);
	});

	it('is no success when this node does not show the file', async () => {
		const ctx = box.open('demo');
		const id = (await createTask(ctx, { title: 'a' })).task.id;
		box.network.answer = [{ machine: 'alpha', state: 'applied', self: true }];
		await expect(attachFiles(ctx, { id, attachments: [image('a.png')] })).rejects.toThrow(WriteOutcomeUnknownError);
		await expect(createTask(ctx, { title: 'b', attachments: [image('a.png')] })).rejects.toThrow(
			WriteOutcomeUnknownError
		);
	});

	it('is no success when the stored file has other bytes', async () => {
		const ctx = box.open('demo');
		const id = (await createTask(ctx, { title: 'a' })).task.id;
		box.network.afterApply = async () => {
			const [view] = attachmentViews(ctx, await ctx.store.get(id));
			fs.writeFileSync(view!.path!, 'other');
		};
		await expect(attachFiles(ctx, { id, attachments: [image('a.png')] })).rejects.toThrow(WriteOutcomeUnknownError);
	});

	it('a refused file sends nothing', async () => {
		const ctx = box.open('demo');
		const id = (await createTask(ctx, { title: 'a' })).task.id;
		await expect(attachFiles(ctx, { id, attachments: [image('a.txt')] })).rejects.toThrow(/a\.txt/);
		await expect(addComment(ctx, { id, text: 't', attachments: [image('a.txt')] })).rejects.toThrow(/a\.txt/);
		expect(operations()).toEqual(['create']);
	});

	it('deleting the task removes its files', async () => {
		const ctx = box.open('demo');
		const { task } = await createTask(ctx, { title: 'a', attachments: [image('a.png')] });
		const [view] = attachmentViews(ctx, task);
		await executeDelete(ctx, await planDelete(ctx, { selector: { kind: 'ids', ids: [task.id] }, cascade: false }));
		expect(fs.existsSync(view!.path!)).toBe(false);
	});
});

describe('repeat of a keyed create with files on a distributed project', () => {
	const KEY = '3f2b6c1e-8d44-4f0a-9a57-0c1d2e3f4a5b';
	const files = [image('a.png'), image('bb.png')];

	it('attaches what the first attempt did not store, once', async () => {
		const ctx = box.open('demo');
		const input = { title: 'a', attachments: files };
		// A plain file where the attachments folder goes: the task is stored, its files are not.
		const blocker = path.join(ctx.storage.dataDir, 'attachments');
		fs.mkdirSync(ctx.storage.dataDir, { recursive: true });
		fs.writeFileSync(blocker, 'in the way');
		await expect(createTask(ctx, input, { idempotencyKey: KEY })).rejects.toThrow();
		fs.rmSync(blocker);

		const second = await createTask(ctx, input, { idempotencyKey: KEY });
		const third = await createTask(ctx, input, { idempotencyKey: KEY });

		expect(second.duplicate).toBe(true);
		expect(stored(ctx, third.task)).toEqual([
			['a.png', 'a.png', [1, 2, 3, 5]],
			['bb.png', 'bb.png', [1, 2, 3, 6]],
		]);
		expect(await ctx.store.list()).toHaveLength(1);
	});

	it('accepts a file attached by hand under another alt, without a second copy', async () => {
		const ctx = box.open('demo');
		const first = await createTask(ctx, { title: 'a' });
		await attachFiles(ctx, { id: first.task.id, attachments: [image('a.png', 'by hand')] });
		// The journal as a keyed create that stored the task but not its file leaves it.
		const journal = new IdempotencyJournal({ dataDir: ctx.storage.dataDir });
		journal.begin(KEY, fingerprintOf({ title: 'a', status: 'backlog', attachments: [files[0]!] }));
		journal.complete(KEY, first.task.id);

		const again = await createTask(ctx, { title: 'a', attachments: [files[0]!] }, { idempotencyKey: KEY });

		expect(again.task.attachments).toHaveLength(1);
	});
});
