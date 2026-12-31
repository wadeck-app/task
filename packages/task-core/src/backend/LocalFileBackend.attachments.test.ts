import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { InvalidCommentTextError } from '../tasks/taskComments';
import { TaskStore } from '../store/TaskStore';
import { LocalFileBackend } from './LocalFileBackend';

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const image = (name: string, alt?: string) => ({
	name,
	mimeType: 'image/png',
	bytes: PNG,
	...(alt !== undefined && { alt }),
});

describe('LocalFileBackend attachments (D57)', () => {
	let root: string;
	let backend: LocalFileBackend;
	let dataDir: string;

	beforeEach(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-backend-contract-'));
		dataDir = path.join(root, 'data');
		fs.mkdirSync(path.join(dataDir, 'tasks'), { recursive: true });
		backend = new LocalFileBackend(new TaskStore(path.join(dataDir, 'tasks')));
	});

	afterEach(() => {
		fs.rmSync(root, { recursive: true, force: true });
	});

	it('copies the file into <data>/attachments/<id>/ and records it on the task', async () => {
		const task = await backend.create({ title: 't', status: 'backlog' });
		const updated = await backend.addAttachments(task.id, [image('shot.png', 'the shot')]);
		const entry = updated.attachments?.[0];
		expect(entry).toMatchObject({ name: 'shot.png', alt: 'the shot', mimeType: 'image/png', size: PNG.byteLength });
		expect(entry?.file).toBe(`attachments/${task.id}/1-shot.png`);
		expect(entry?.commentId).toBeUndefined();
		const stored = path.join(dataDir, ...entry!.file.split('/'));
		expect(stored).toBe(path.join(dataDir, 'attachments', task.id, '1-shot.png'));
		expect(new Uint8Array(fs.readFileSync(stored))).toEqual(PNG);
	});

	it('two files with the same name in two adds never overwrite each other', async () => {
		const task = await backend.create({ title: 't', status: 'backlog' });
		await backend.addAttachments(task.id, [image('a.png')]);
		const updated = await backend.addAttachments(task.id, [image('a.png')]);
		expect(updated.attachments?.map(a => a.file)).toEqual([
			`attachments/${task.id}/1-a.png`,
			`attachments/${task.id}/2-a.png`,
		]);
	});

	it('a comment with attachments links each file to the comment and answers the absolute paths', async () => {
		const task = await backend.create({ title: 't', status: 'backlog' });
		const change = await backend.addComment(task.id, 'see', { attachments: [image('x.png')] });
		const entry = change.task.attachments?.[0];
		expect(entry?.commentId).toBe(change.comment.id);
		expect(change.attachments).toEqual([
			{ name: 'x.png', alt: 'x.png', url: path.join(dataDir, 'attachments', task.id, '1-x.png') },
		]);
	});

	it('a refused file writes nothing: no file, no comment, no entry', async () => {
		const task = await backend.create({ title: 't', status: 'backlog' });
		await expect(
			backend.addAttachments(task.id, [image('ok.png'), { name: 'doc.txt', mimeType: 'text/plain', bytes: PNG }])
		).rejects.toBeInstanceOf(InvalidCommentTextError);
		await expect(
			backend.addComment(task.id, 'hi', {
				attachments: [{ name: 'a.png', mimeType: 'image/png', bytes: new Uint8Array(0) }],
			})
		).rejects.toBeInstanceOf(InvalidCommentTextError);
		const read = await backend.get(task.id);
		expect(read.attachments).toBeUndefined();
		expect(read.comments).toBeUndefined();
		expect(fs.existsSync(path.join(dataDir, 'attachments', task.id))).toBe(false);
	});

	it('a name with a path separator is refused', async () => {
		const task = await backend.create({ title: 't', status: 'backlog' });
		await expect(backend.addAttachments(task.id, [image('../evil.png')])).rejects.toThrow(
			/invalid attachment name/
		);
	});

	it('deleting the task removes its folder', async () => {
		const task = await backend.create({ title: 't', status: 'backlog' });
		await backend.addAttachments(task.id, [image('a.png')]);
		await backend.deleteTask(task.id);
		expect(fs.existsSync(path.join(dataDir, 'attachments', task.id))).toBe(false);
	});
});
