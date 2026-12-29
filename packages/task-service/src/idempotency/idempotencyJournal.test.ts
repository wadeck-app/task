import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { IdempotencyJournalError, IdempotencyKeyReuseError, IdempotencyUncertainError } from './idempotencyErrors.js';
import { DEFAULT_TTL_MS, IdempotencyJournal, JOURNAL_FILE } from './idempotencyJournal.js';

const KEY = 'key-0000001';
const OTHER = 'key-0000002';
const PRINT = 'a'.repeat(64);

describe('IdempotencyJournal', () => {
	let dir: string;
	let clock: number;
	const open = (extra: { ttlMs?: number; maxEntries?: number } = {}): IdempotencyJournal =>
		new IdempotencyJournal({ dataDir: dir, now: () => clock, ...extra });
	const text = (): string => fs.readFileSync(path.join(dir, JOURNAL_FILE), 'utf8');

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-idempotency-'));
		clock = Date.parse('2026-11-29T10:00:00Z');
	});
	afterEach(() => {
		fs.rmSync(dir, { recursive: true, force: true });
	});

	it('records a new key as creating, then created with the task id, and answers it again', () => {
		const journal = open();

		expect(journal.begin(KEY, PRINT)).toEqual({ kind: 'new' });
		expect(JSON.parse(text()).entries[KEY]).toMatchObject({ state: 'creating', fingerprint: PRINT });
		journal.complete(KEY, 'task-1');
		expect(JSON.parse(text()).entries[KEY]).toMatchObject({ state: 'created', taskId: 'task-1' });

		expect(journal.begin(KEY, PRINT)).toEqual({ kind: 'created', taskId: 'task-1' });
	});

	it('never stores the text of a task: the file holds the key, a hash, a state and an instant', () => {
		const journal = open();
		journal.begin(KEY, PRINT);
		journal.complete(KEY, 'task-1');

		expect(Object.keys(JSON.parse(text()).entries[KEY]).sort()).toEqual(['at', 'fingerprint', 'state', 'taskId']);
	});

	it('refuses the same key with another content, naming the task of the first attempt', () => {
		const journal = open();
		journal.begin(KEY, PRINT);
		journal.complete(KEY, 'task-1');

		expect(() => journal.begin(KEY, 'b'.repeat(64))).toThrow(IdempotencyKeyReuseError);
		expect(() => journal.begin(KEY, 'b'.repeat(64))).toThrow(/task-1/);
	});

	it('refuses a key whose earlier attempt never ended: uncertain, never a second create', () => {
		const journal = open();
		journal.begin(KEY, PRINT);

		expect(() => open().begin(KEY, PRINT)).toThrow(IdempotencyUncertainError);
		expect(() => open().begin(KEY, PRINT)).toThrow(/2026-11-29T10:00:00/);
	});

	it('frees a key whose create certainly did nothing (forget), and restarts a stale one', () => {
		const journal = open();
		journal.begin(KEY, PRINT);
		journal.forget(KEY);
		expect(journal.begin(KEY, PRINT)).toEqual({ kind: 'new' });
		journal.complete(KEY, 'task-1');

		journal.restart(KEY, PRINT);

		expect(JSON.parse(text()).entries[KEY]).toMatchObject({ state: 'creating' });
		expect(() => journal.begin(KEY, PRINT)).toThrow(IdempotencyUncertainError);
	});

	it('forgets a key that is not there without writing a file', () => {
		open().forget(KEY);

		expect(fs.existsSync(path.join(dir, JOURNAL_FILE))).toBe(false);
	});

	it('purges the entries older than the lifetime at the next write, whatever their state', () => {
		const journal = open();
		journal.begin(KEY, PRINT);
		journal.complete(KEY, 'task-1');
		journal.begin(OTHER, PRINT);
		clock += DEFAULT_TTL_MS + 1000;

		expect(open().begin(KEY, 'b'.repeat(64))).toEqual({ kind: 'new' });
		expect(Object.keys(JSON.parse(text()).entries)).toEqual([KEY]);
	});

	it('keeps an entry younger than the lifetime', () => {
		const journal = open();
		journal.begin(KEY, PRINT);
		journal.complete(KEY, 'task-1');
		clock += DEFAULT_TTL_MS - 1000;

		expect(open().begin(KEY, PRINT)).toEqual({ kind: 'created', taskId: 'task-1' });
	});

	it('refuses a new key over the cap, naming the file and the fix, and still answers a known key', () => {
		const journal = open({ maxEntries: 2 });
		journal.begin('key-0000001', PRINT);
		journal.complete('key-0000001', 't1');
		journal.begin('key-0000002', PRINT);
		journal.complete('key-0000002', 't2');

		expect(() => journal.begin('key-0000003', PRINT)).toThrow(IdempotencyJournalError);
		expect(() => journal.begin('key-0000003', PRINT)).toThrow(/holds 2 keys/);
		expect(journal.begin('key-0000001', PRINT)).toEqual({ kind: 'created', taskId: 't1' });
	});

	it('never replaces a damaged file: it says what is wrong and how to go on', () => {
		fs.writeFileSync(path.join(dir, JOURNAL_FILE), '{ not json');

		const failure = (() => {
			try {
				open().begin(KEY, PRINT);
			} catch (error) {
				return error as IdempotencyJournalError;
			}
			return undefined;
		})();

		expect(failure).toBeInstanceOf(IdempotencyJournalError);
		expect(failure?.message).toContain('is damaged');
		expect(failure?.hint).toContain('move the file away');
		expect(text()).toBe('{ not json');
	});

	it.each([
		['an unknown version', JSON.stringify({ version: 2, entries: {} })],
		['no entries', JSON.stringify({ version: 1 })],
		['an array of entries', JSON.stringify({ version: 1, entries: [] })],
		['a malformed entry', JSON.stringify({ version: 1, entries: { [KEY]: { state: 'created' } } })],
		[
			'a created entry without a task id',
			JSON.stringify({ version: 1, entries: { [KEY]: { fingerprint: PRINT, state: 'created', at: 'x' } } }),
		],
	])('refuses %s', (_name, content) => {
		fs.writeFileSync(path.join(dir, JOURNAL_FILE), content);

		expect(() => open().begin(KEY, PRINT)).toThrow(IdempotencyJournalError);
	});

	it('shares the file between two instances (one process per request): the second sees the first', () => {
		open().begin(KEY, PRINT);
		open().complete(KEY, 'task-1');

		expect(open().begin(KEY, PRINT)).toEqual({ kind: 'created', taskId: 'task-1' });
	});

	it('names the unreadable file when the journal cannot be read', () => {
		// A directory where the file should be: readFileSync fails with EISDIR, never ENOENT.
		fs.mkdirSync(path.join(dir, JOURNAL_FILE));

		expect(() => open().begin(KEY, PRINT)).toThrow(/cannot be read/);
	});
});

describe('idempotency journal and an operation replayed (actor redelivery)', () => {
	it('lets the SAME operation run its unfinished create again, and no other', () => {
		const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-journal-op-'));
		const journal = new IdempotencyJournal({ dataDir });
		expect(journal.begin('key-00000001', 'f', 'operation-1')).toEqual({ kind: 'new' });
		expect(journal.begin('key-00000001', 'f', 'operation-1')).toEqual({ kind: 'new' });
		expect(() => journal.begin('key-00000001', 'f', 'operation-2')).toThrow(IdempotencyUncertainError);
		expect(() => journal.begin('key-00000001', 'f')).toThrow(IdempotencyUncertainError);
		fs.rmSync(dataDir, { recursive: true, force: true });
	});
});
