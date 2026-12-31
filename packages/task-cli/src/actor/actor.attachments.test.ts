// Files in a delivery line: verified, copied before `done`, the same records on every node and on every redelivery.
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { derivedTaskId } from '@wadeck-app/task-core';

import { cutAfterWrite, harness } from './actor.testkit.js';
import type { Harness, Sent } from './actor.testkit.js';

const BYTES = Buffer.from([1, 2, 3, 4]);
const sha256 = crypto.createHash('sha256').update(BYTES).digest('hex');
const TASK = derivedTaskId('files-0001');
const create: Sent = { id: 'files-0001', operation: 'create', input: { title: 't', status: 'backlog' } };

let store: string;
let blob: string;
beforeEach(() => {
	store = fs.mkdtempSync(path.join(os.tmpdir(), 'task-actor-'));
	blob = path.join(store, sha256);
	fs.writeFileSync(blob, BYTES);
});
afterEach(() => fs.rmSync(store, { recursive: true, force: true }));

const files = (name = 'a.png#the shot') => [{ name, size: BYTES.length, sha256, path: blob }];

async function withTask(): Promise<Harness> {
	const h = await harness();
	await h.send(create);
	return h;
}
const attach = (h: Harness, over: Partial<Sent> = {}): Sent => ({
	id: 'files-0002',
	operation: 'addAttachments',
	command: `task addAttachments -v 2 -p ${h.project.name}`,
	input: { id: TASK },
	attachments: files(),
	...over,
});
const records = (h: Harness) => h.task(TASK)['attachments'] as { name: string; alt: string; file: string }[];
const copy = (h: Harness, file: string) => fs.readFileSync(path.join(h.project.storage.dataDir, file));

describe('files of a message', () => {
	it('are copied into the data folder before done; the delivered file may then vanish', async () => {
		const h = await withTask();
		expect((await h.send(attach(h))).result).toBe('applied');
		fs.rmSync(blob);
		expect(records(h)).toMatchObject([{ name: 'a.png', alt: 'the shot', mimeType: 'image/png', size: 4 }]);
		expect(copy(h, records(h)[0]!.file)).toEqual(BYTES);
		// Redelivered after the file is gone: already applied.
		expect((await h.send(attach(h, { redelivery: true }))).result).toBe('applied');
		expect(records(h)).toHaveLength(1);
	});

	it.each(['create', 'addComment'] as const)('%s takes them too', async operation => {
		const h = await withTask();
		const input = operation === 'create' ? { title: 'u', status: 'backlog' } : { id: TASK, text: 'see' };
		const command = `task ${operation} -v 2 -p ${h.project.name}`;
		expect((await h.send(attach(h, { operation, input, command }))).result).toBe('applied');
		const id = operation === 'create' ? derivedTaskId('files-0002') : TASK;
		expect(h.task(id)['attachments']).toHaveLength(1);
	});

	it('a redelivery after a cut write ends like one delivery', async () => {
		const h = await withTask();
		await h.send(attach(h), { openStorage: cutAfterWrite(['addAttachments']) });
		const first = h.snapshot();
		expect((await h.send(attach(h, { redelivery: true }))).result).toBe('applied');
		expect(h.snapshot()).toEqual(first);
		expect(records(h)).toHaveLength(1);
	});

	it('the same idempotency key with other files is refused, never answered with the first task', async () => {
		const h = await harness();
		const keyed = (id: string, name: string): Sent =>
			attach(h, {
				id,
				operation: 'create',
				command: `task create -v 2 -p ${h.project.name}`,
				input: { title: 'u', status: 'backlog', idempotencyKey: 'files-key-0001' },
				attachments: files(name),
			});
		expect((await h.send(keyed('files-0002', 'a.png'))).result).toBe('applied');
		expect((await h.send(keyed('files-0003', 'a.png'))).result).toBe('applied');
		const other = await h.send(keyed('files-0004', 'b.png'));
		expect(other.result).not.toBe('applied');
		expect(other.reason).toContain('already used');
	});

	it('give the same records on two nodes', async () => {
		const [one, two] = [await withTask(), await withTask()];
		await one.send(attach(one));
		await two.send(attach(two));
		expect(records(one)).toEqual(records(two));
	});

	it.each([
		['other bytes', () => fs.writeFileSync(blob, Buffer.from([9, 9, 9, 9]))],
		['another size', () => fs.writeFileSync(blob, Buffer.from([1]))],
		['no file', () => fs.rmSync(blob)],
	])('%s: unavailable, nothing written', async (_label, damage) => {
		const h = await withTask();
		damage();
		const before = h.snapshot();
		expect((await h.send(attach(h))).result).toBe('unavailable');
		expect(h.snapshot()).toEqual(before);
	});

	it('a message of schema 2 that arrives without its files is not applied', async () => {
		const h = await withTask();
		const command = `task create -v 2 -p ${h.project.name}`;
		const answer = await h.send(
			attach(h, {
				operation: 'create',
				command,
				input: { title: 'u', status: 'backlog' },
				attachments: undefined,
			})
		);
		expect(answer.result).toBe('unavailable');
		expect(answer.reason).toContain('machine cli update');
	});

	it('files on an operation that takes none are refused', async () => {
		const h = await withTask();
		const command = `task addLabel -v 2 -p ${h.project.name}`;
		const answer = await h.send(attach(h, { operation: 'addLabel', command, input: { id: TASK, label: 'x' } }));
		expect(answer.result).not.toBe('applied');
	});

	it('deleting the task removes the files', async () => {
		const h = await withTask();
		await h.send(attach(h));
		const file = records(h)[0]!.file;
		await h.send({ id: 'files-0003', operation: 'deleteTasks', input: { ids: [{ id: TASK }] } });
		expect(fs.existsSync(path.join(h.project.storage.dataDir, file))).toBe(false);
	});
});
