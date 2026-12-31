import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { BackendRejectedError, TaskNotFoundError } from '@wadeck-app/task-core';
import type { VersionedRecord } from '@wadeck-app/task-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
	IdempotencyJournalError,
	IdempotencyKeyReuseError,
	IdempotencyUncertainError,
	InvalidIdempotencyKeyError,
} from './idempotencyErrors.js';
import { IdempotencyJournal, JOURNAL_FILE } from './idempotencyJournal.js';
import { assertIdempotencyKey, createWithJournal, fingerprintOf } from './idempotentCreate.js';

const KEY = '3f2b6c1e-8d44-4f0a-9a57-0c1d2e3f4a5b';
const INPUT = { title: 'Write the plan', status: 'backlog' } as const;

function record(id: string): VersionedRecord {
	return { id, title: 'Write the plan', status: 'backlog', revision: 'r1' } as unknown as VersionedRecord;
}

describe('createWithJournal', () => {
	let dir: string;
	let journal: IdempotencyJournal;
	let created: number;
	let stored: Map<string, VersionedRecord>;
	const deps = (failWith?: Error) => ({
		journal,
		create: (): Promise<VersionedRecord> => {
			if (failWith !== undefined) return Promise.reject(failWith);
			created++;
			const task = record(`task-${created}`);
			stored.set(task.id, task);
			return Promise.resolve(task);
		},
		get: (id: string): Promise<VersionedRecord> => {
			const found = stored.get(id);
			return found === undefined ? Promise.reject(new TaskNotFoundError(id)) : Promise.resolve(found);
		},
	});

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-idempotency-'));
		journal = new IdempotencyJournal({ dataDir: dir });
		created = 0;
		stored = new Map();
	});
	afterEach(() => {
		fs.rmSync(dir, { recursive: true, force: true });
	});

	it('creates once and answers the same task for the same key and content, flagged duplicate', async () => {
		const first = await createWithJournal(deps(), KEY, INPUT);
		const second = await createWithJournal(deps(), KEY, INPUT);

		expect(first).toMatchObject({ duplicate: false, recreated: false });
		expect(second).toMatchObject({ duplicate: true, recreated: false });
		expect(second.task.id).toBe(first.task.id);
		expect(created).toBe(1);
	});

	it('treats another key as another create', async () => {
		await createWithJournal(deps(), KEY, INPUT);
		await createWithJournal(deps(), `${KEY}-2`, INPUT);

		expect(created).toBe(2);
	});

	it('refuses the same key for another text, another parent or another status, and creates nothing', async () => {
		await createWithJournal(deps(), KEY, INPUT);

		await expect(createWithJournal(deps(), KEY, { ...INPUT, title: 'Other' })).rejects.toThrow(
			IdempotencyKeyReuseError
		);
		await expect(createWithJournal(deps(), KEY, { ...INPUT, parentId: 'p1' })).rejects.toThrow(
			IdempotencyKeyReuseError
		);
		await expect(createWithJournal(deps(), KEY, { ...INPUT, status: 'done' })).rejects.toThrow(
			IdempotencyKeyReuseError
		);
		expect(created).toBe(1);
	});

	it('makes the task again, saying so, when the task of the first attempt is gone', async () => {
		const first = await createWithJournal(deps(), KEY, INPUT);
		stored.delete(first.task.id);

		const again = await createWithJournal(deps(), KEY, INPUT);

		expect(again).toMatchObject({ duplicate: false, recreated: true });
		expect(again.task.id).not.toBe(first.task.id);
		expect(created).toBe(2);
		// ... and the new one is what the key answers from now on.
		expect((await createWithJournal(deps(), KEY, INPUT)).task.id).toBe(again.task.id);
	});

	it('does not hide a read failure of the first task as "gone"', async () => {
		await createWithJournal(deps(), KEY, INPUT);
		const failing = { ...deps(), get: () => Promise.reject(new Error('the storage is down')) };

		await expect(createWithJournal(failing, KEY, INPUT)).rejects.toThrow('the storage is down');
		expect(created).toBe(1);
	});

	it('frees the key after a refusal that happened before any write, so the fixed request can go on', async () => {
		const refusal = new BackendRejectedError('github', 'create', 'no', 'fix it');

		await expect(createWithJournal(deps(refusal), KEY, INPUT)).rejects.toBe(refusal);

		expect((await createWithJournal(deps(), KEY, INPUT)).duplicate).toBe(false);
	});

	it('keeps the attempt in doubt after a failure that may have been applied (timeout...): the next try is uncertain', async () => {
		await expect(createWithJournal(deps(new Error('timed out')), KEY, INPUT)).rejects.toThrow('timed out');

		await expect(createWithJournal(deps(), KEY, INPUT)).rejects.toThrow(IdempotencyUncertainError);
		expect(created).toBe(0);
	});

	it('says the task WAS created when only the journal could not record it', async () => {
		const broken = {
			...deps(),
			journal: Object.assign(Object.create(journal) as IdempotencyJournal, {
				complete: () => {
					throw new Error('disk full');
				},
			}),
		};

		const failure = (await createWithJournal(broken, KEY, INPUT).then(
			() => undefined,
			(error: unknown) => error
		)) as IdempotencyJournalError | undefined;

		expect(failure).toBeInstanceOf(IdempotencyJournalError);
		expect(failure?.message).toContain('task-1 WAS created');
		expect(failure?.message).toContain('disk full');
	});

	it('refuses a key the rules refuse before touching the journal or the storage', async () => {
		await expect(createWithJournal(deps(), 'short', INPUT)).rejects.toThrow(InvalidIdempotencyKeyError);

		expect(created).toBe(0);
		expect(fs.existsSync(path.join(dir, JOURNAL_FILE))).toBe(false);
	});
});

describe('fingerprintOf and assertIdempotencyKey', () => {
	it('is the same for the same content, different for any field, and ignores the creation instant', () => {
		const base = fingerprintOf({ title: 'a', status: 'backlog' });

		expect(fingerprintOf({ title: 'a', status: 'backlog' })).toBe(base);
		expect(fingerprintOf({ title: 'a', status: 'backlog', description: undefined })).toBe(base);
		expect(fingerprintOf({ title: 'b', status: 'backlog' })).not.toBe(base);
		expect(fingerprintOf({ title: 'a', status: 'done' })).not.toBe(base);
		expect(fingerprintOf({ title: 'a', status: 'backlog', parentId: 'p' })).not.toBe(base);
		expect(fingerprintOf({ title: 'a', status: 'backlog', description: 'd' })).not.toBe(base);
		// "no description" and "empty description" are not the same request.
		expect(fingerprintOf({ title: 'a', status: 'backlog', description: '' })).not.toBe(base);
		expect(base).toMatch(/^[0-9a-f]{64}$/);
	});

	it('covers the files (bytes, name, alt, order); a create without files hashes as before files existed', () => {
		const input = { title: 'a', status: 'backlog' } as const;
		const file = (name: string, byte: number, alt?: string) => ({
			name,
			mimeType: 'image/png',
			bytes: new Uint8Array([byte]),
			...(alt === undefined ? {} : { alt }),
		});
		const of = (...attachments: ReturnType<typeof file>[]): string => fingerprintOf({ ...input, attachments });
		const one = of(file('a.png', 1));

		// Pinned: the value journals written before the upgrade hold.
		const legacy = crypto.createHash('sha256').update('["a",null,null,"backlog"]').digest('hex');
		expect(fingerprintOf(input)).toBe(legacy);
		expect(of()).toBe(legacy);
		expect(one).not.toBe(legacy);
		expect(of(file('a.png', 1))).toBe(one);
		// An absent alt is stored as the name.
		expect(of(file('a.png', 1, 'a.png'))).toBe(one);
		expect(of(file('a.png', 2))).not.toBe(one);
		expect(of(file('b.png', 1, 'a.png'))).not.toBe(one);
		expect(of(file('a.png', 1, 'shot'))).not.toBe(one);
		expect(of(file('a.png', 1), file('b.png', 2))).not.toBe(of(file('b.png', 2), file('a.png', 1)));
		expect(fingerprintOf({ ...input, attachments: [file('a.png', 1)] }, 'bob')).not.toBe(one);
	});

	it('names the rule when the key is refused', () => {
		expect(() => assertIdempotencyKey('abc')).toThrow(InvalidIdempotencyKeyError);
		expect(() => assertIdempotencyKey('abc')).toThrow(/3 characters/);
		expect(() => assertIdempotencyKey(KEY)).not.toThrow();
	});
});
