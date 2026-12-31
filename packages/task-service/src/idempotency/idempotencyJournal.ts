// The idempotency journal of a project: `<data>/idempotency.json`, one entry per key, written BEFORE a keyed create (state `creating`)
// and completed AFTER it (state `created` + the task id). It sits in front of the storage, so it works the same for every backend and
// the text of a task never enters it (a fingerprint of the content does). A key that created a task answers that task again; a key
// whose attempt never ended is an uncertainty the person resolves, never a second create.
//
// Synchronous on purpose, like the lock it uses: the project write lock cannot be held across an awaited storage request, so the flow
// is three short locked steps around the (unlocked) create. Several processes share it through
// the file and the lock `<data>/.idempotency-lock`.
import * as fs from 'node:fs';
import * as path from 'node:path';

import { ProjectWriteLock } from '@wadeck-app/task-core';
import type { WriteLockOptions } from '@wadeck-app/task-core';
import { writeFileAtomic } from '@wadeck-app/project-sdk';

import { IdempotencyJournalError, IdempotencyKeyReuseError, IdempotencyUncertainError } from './idempotencyErrors.js';

export const JOURNAL_FILE = 'idempotency.json';
export const JOURNAL_LOCK_FILE = '.idempotency-lock';
export const DEFAULT_TTL_MS = 7 * 24 * 3600 * 1000;
export const DEFAULT_MAX_ENTRIES = 5000;

export interface JournalEntry {
	/** A hash of the content of the request (never the text). */
	fingerprint: string;
	state: 'creating' | 'created';
	taskId?: string;
	/** The stamped operation (actor message) that started the attempt: its replay may run the create again. */
	operationId?: string;
	/** ISO instant of the last change of the entry. */
	at: string;
}

export interface IdempotencyJournalOptions {
	dataDir: string;
	/** The clock in ms (tests). */
	now?: () => number;
	ttlMs?: number;
	maxEntries?: number;
	lock?: WriteLockOptions;
}

/** What `begin` found: nothing yet (the entry is now `creating`), or a finished attempt. */
export type BeginOutcome = { kind: 'new' } | { kind: 'created'; taskId: string };

interface JournalFile {
	version: 1;
	entries: Record<string, JournalEntry>;
}

function isEntry(value: unknown): value is JournalEntry {
	if (typeof value !== 'object' || value === null) return false;
	const entry = value as Partial<JournalEntry>;
	return (
		typeof entry.fingerprint === 'string' &&
		(entry.state === 'creating' || entry.state === 'created') &&
		typeof entry.at === 'string' &&
		(entry.taskId === undefined || typeof entry.taskId === 'string') &&
		(entry.state === 'creating' || typeof entry.taskId === 'string')
	);
}

export class IdempotencyJournal {
	readonly file: string;
	private readonly lock: ProjectWriteLock;
	private readonly now: () => number;
	private readonly ttlMs: number;
	private readonly maxEntries: number;

	constructor(options: IdempotencyJournalOptions) {
		this.file = path.join(options.dataDir, JOURNAL_FILE);
		this.lock = new ProjectWriteLock(path.join(options.dataDir, JOURNAL_LOCK_FILE), options.lock);
		this.now = options.now ?? Date.now;
		this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
		this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
	}

	/**
	 * Looks the key up and, when it is new, records `creating`. Throws {@link IdempotencyKeyReuseError} (other content) and
	 * {@link IdempotencyUncertainError} (an earlier attempt never ended), {@link IdempotencyJournalError} (damaged or full journal).
	 */
	begin(key: string, fingerprint: string, operationId?: string): BeginOutcome {
		return this.lock.run(() => {
			const journal = this.load();
			this.purge(journal);
			const entry = journal.entries[key];
			if (entry === undefined) {
				this.ensureRoom(journal);
				journal.entries[key] = {
					fingerprint,
					state: 'creating',
					...(operationId === undefined ? {} : { operationId }),
					at: this.stamp(),
				};
				this.save(journal);
				return { kind: 'new' } as const;
			}
			if (entry.fingerprint !== fingerprint) throw new IdempotencyKeyReuseError(entry.taskId, entry.at);
			if (entry.state === 'creating') {
				// A stamped create recognises its own effect: replaying the same operation never makes a second task.
				if (operationId !== undefined && entry.operationId === operationId) return { kind: 'new' } as const;
				throw new IdempotencyUncertainError(entry.at);
			}
			return { kind: 'created', taskId: entry.taskId! } as const;
		});
	}

	/** Throws what {@link begin} would for this key and content. Reads only. */
	check(key: string, fingerprint: string): void {
		const entry = this.load().entries[key];
		if (entry === undefined || Date.parse(entry.at) < this.now() - this.ttlMs) return;
		if (entry.fingerprint !== fingerprint) throw new IdempotencyKeyReuseError(entry.taskId, entry.at);
		if (entry.state === 'creating') throw new IdempotencyUncertainError(entry.at);
	}

	/** The task a finished attempt with this key made, when the journal still holds it. Reads only. */
	taskOf(key: string): string | undefined {
		const entry = this.load().entries[key];
		return entry?.state === 'created' ? entry.taskId : undefined;
	}

	/** The task of a finished entry no longer exists: start the attempt again under the same key (state `creating`). */
	restart(key: string, fingerprint: string, operationId?: string): void {
		this.lock.run(() => {
			const journal = this.load();
			journal.entries[key] = {
				fingerprint,
				state: 'creating',
				...(operationId === undefined ? {} : { operationId }),
				at: this.stamp(),
			};
			this.save(journal);
		});
	}

	/** The create ended and made `taskId`. */
	complete(key: string, taskId: string): void {
		this.lock.run(() => {
			const journal = this.load();
			const entry = journal.entries[key];
			journal.entries[key] = {
				fingerprint: entry?.fingerprint ?? '',
				state: 'created',
				taskId,
				at: this.stamp(),
			};
			this.save(journal);
		});
	}

	/** The create certainly did nothing (a refusal before any write): the key is free again. */
	forget(key: string): void {
		this.lock.run(() => {
			const journal = this.load();
			if (journal.entries[key] === undefined) return;
			delete journal.entries[key];
			this.save(journal);
		});
	}

	private stamp(): string {
		return new Date(this.now()).toISOString();
	}

	private load(): JournalFile {
		let text: string;
		try {
			text = fs.readFileSync(this.file, 'utf8');
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, entries: {} };
			throw new IdempotencyJournalError(
				`the idempotency journal ${this.file} cannot be read: ${(error as Error).message}`,
				'Check the permissions of the data folder of the project, then retry. Nothing was created.'
			);
		}
		const damaged = (why: string): IdempotencyJournalError =>
			new IdempotencyJournalError(
				`the idempotency journal ${this.file} is damaged (${why})`,
				`Nothing was created. Check that no keyed create is in doubt (task list --fresh), then move the file away: the next keyed create starts a new journal. It is never replaced silently.`
			);
		let parsed: unknown;
		try {
			parsed = JSON.parse(text);
		} catch (error) {
			throw damaged((error as Error).message);
		}
		const value = parsed as Partial<JournalFile> | null;
		if (value === null || typeof value !== 'object' || value.version !== 1)
			throw damaged('unknown format or version');
		if (typeof value.entries !== 'object' || value.entries === null || Array.isArray(value.entries)) {
			throw damaged('no entries object');
		}
		for (const [key, entry] of Object.entries(value.entries)) {
			if (!isEntry(entry)) throw damaged(`the entry of a key (${key.slice(0, 8)}...) is malformed`);
		}
		return { version: 1, entries: { ...value.entries } };
	}

	private save(journal: JournalFile): void {
		writeFileAtomic(this.file, `${JSON.stringify(journal)}\n`);
	}

	/** Entries older than the lifetime are forgotten, whatever their state. */
	private purge(journal: JournalFile): void {
		const limit = this.now() - this.ttlMs;
		for (const [key, entry] of Object.entries(journal.entries)) {
			if (Date.parse(entry.at) < limit) delete journal.entries[key];
		}
	}

	private ensureRoom(journal: JournalFile): void {
		if (Object.keys(journal.entries).length < this.maxEntries) return;
		throw new IdempotencyJournalError(
			`the idempotency journal ${this.file} holds ${this.maxEntries} keys, the most it keeps`,
			`Nothing was created. Entries expire after ${Math.round(this.ttlMs / 3600_000)} hours; wait, or move the file away once no keyed create is in doubt.`
		);
	}
}
