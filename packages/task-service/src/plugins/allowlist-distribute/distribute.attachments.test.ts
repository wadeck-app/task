// Files on a distributed project: the message declares them, each node's actor copies them, the sender reads them back.
import * as fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WriteOutcomeUnknownError, parseActorCommand } from '@wadeck-app/task-core';

import { addComment } from '../../tasks/comments.js';
import { createTask } from '../../tasks/createTask.js';
import { executeDelete, planDelete } from '../../tasks/deleteTasks.js';
import { attachFiles, attachmentViews } from '../../tasks/taskAttachments.js';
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
