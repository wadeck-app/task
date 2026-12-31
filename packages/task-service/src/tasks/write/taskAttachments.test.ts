import * as fs from 'node:fs';
import * as path from 'node:path';

import { InvalidCommentTextError, UnsupportedByBackendError } from '@wadeck-app/task-core';

import { createTestContext, type TestContext } from '../../testing/testHelpers.js';
import { addComment } from './comments.js';
import { showTask } from '../read/showTask.js';
import { attachFiles, checkTaskAttachments } from './taskAttachments.js';

const PNG = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const image = (name: string) => ({ name, mimeType: 'image/png', bytes: PNG });

describe('task attachments use cases (local storage)', () => {
	let t: TestContext;
	let id: string;
	beforeEach(async () => {
		t = createTestContext();
		id = (await t.ctx.store.create({ title: 'Title', status: 'backlog' })).id;
	});
	afterEach(() => t.cleanup());

	it('attachFiles keeps the file in the data dir and show lists it with its absolute path', async () => {
		await attachFiles(t.ctx, { id: id.slice(0, 4), attachments: [image('shot.png')] });

		const shown = (await showTask(t.ctx, { id })) as {
			attachments?: Array<{ name: string; path: string; size: number }>;
		};
		expect(shown.attachments).toHaveLength(1);
		expect(shown.attachments![0]).toMatchObject({ name: 'shot.png', size: PNG.byteLength });
		expect(shown.attachments![0]!.path).toBe(path.join(t.ctx.storage.dataDir, 'attachments', id, '1-shot.png'));
		expect(new Uint8Array(fs.readFileSync(shown.attachments![0]!.path))).toEqual(PNG);
	});

	it('a task without attachment has no attachments key in show', async () => {
		expect(await showTask(t.ctx, { id })).not.toHaveProperty('attachments');
	});

	it('a comment with attachments is listed by show too and answers the stored path', async () => {
		const result = await addComment(t.ctx, { id, text: 'see', attachments: [image('c.png')] });

		expect(result.attachments?.[0]?.url).toBe(path.join(t.ctx.storage.dataDir, 'attachments', id, '1-c.png'));
		expect(((await showTask(t.ctx, { id })) as { attachments: unknown[] }).attachments).toHaveLength(1);
	});

	it('a refused file throws before any write', async () => {
		expect(() => checkTaskAttachments(t.ctx, [{ name: 'a.txt', mimeType: 'text/plain', bytes: PNG }])).toThrow(
			InvalidCommentTextError
		);
		await expect(
			attachFiles(t.ctx, { id, attachments: [image('ok.png'), image('ok.png')] })
		).rejects.toBeInstanceOf(InvalidCommentTextError);
		expect(fs.existsSync(path.join(t.ctx.storage.dataDir, 'attachments', id))).toBe(false);
	});

	it('a storage without the capability refuses with the fill name', () => {
		const other = {
			...t.ctx,
			store: new Proxy(t.ctx.store, {
				get: (target, key) =>
					key === 'kind'
						? 'github'
						: key === 'capabilities'
							? { ...target.capabilities, taskAttachments: false }
							: Reflect.get(target, key),
			}),
		};
		expect(() => checkTaskAttachments(other, [image('a.png')])).toThrow(UnsupportedByBackendError);
	});
});
