// The keyed create in front of ANY storage: journal, then the storage's own create, then the journal again.
import * as crypto from 'node:crypto';

import {
	BackendRejectedError,
	derivedTaskId,
	PartialCreateError,
	TaskNotFoundError,
	UnsupportedByBackendError,
	WriteLockTimeoutError,
	idempotencyKeyProblem,
} from '@wadeck-app/task-core';
import type { CreateTaskInput, VersionedRecord } from '@wadeck-app/task-core';

import { PeerUnreachableError, RemoteHopLimitError, RemoteSchemaError } from '../plugins/kinds.js';
import { IdempotencyJournalError, InvalidIdempotencyKeyError } from './idempotencyErrors.js';
import type { IdempotencyJournal } from './idempotencyJournal.js';

export interface KeyedCreateOutcome {
	task: VersionedRecord;
	duplicate: boolean;
	/** The earlier attempt made a task that no longer exists: it was made again (said in the answer, never silent). */
	recreated: boolean;
}

/** The fields that make a create "the same": what the storage will be given. A creation instant is not part of it. */
export function fingerprintOf(
	input: Pick<CreateTaskInput, 'title' | 'status' | 'parentId' | 'description' | 'attachments'>,
	requester?: string
): string {
	// The requester and the files are appended only when given, so the fingerprints of keys already in a journal stay valid.
	const files = (input.attachments ?? []).map(file => [
		file.name,
		// The alt a storage keeps: the name when none was given.
		file.alt ?? file.name,
		crypto.createHash('sha256').update(file.bytes).digest('hex'),
	]);
	const canonical = JSON.stringify([
		input.title,
		input.description ?? null,
		input.parentId ?? null,
		input.status,
		...(requester === undefined ? [] : [requester]),
		...(files.length === 0 ? [] : [files]),
	]);
	return crypto.createHash('sha256').update(canonical).digest('hex');
}

/** Throws {@link InvalidIdempotencyKeyError} for a key the rules refuse. */
export function assertIdempotencyKey(key: string): void {
	const problem = idempotencyKeyProblem(key);
	if (problem !== undefined) throw new InvalidIdempotencyKeyError(problem);
}

/** A failure that certainly happened BEFORE anything was written: the key can be used again. Any other leaves the attempt in doubt. */
function certainlyNotApplied(error: unknown): boolean {
	return (
		error instanceof BackendRejectedError ||
		error instanceof PeerUnreachableError ||
		error instanceof RemoteHopLimitError ||
		error instanceof RemoteSchemaError ||
		error instanceof UnsupportedByBackendError ||
		error instanceof TaskNotFoundError ||
		error instanceof WriteLockTimeoutError
	);
}

export interface KeyedCreateDeps {
	journal: IdempotencyJournal;
	/** The storage's create. */
	create(): Promise<VersionedRecord>;
	/** The storage's read of one task by its exact id. */
	get(id: string): Promise<VersionedRecord>;
	/** Set for a stamped create (actor): a replay of this operation is its own attempt, not a duplicate. */
	operationId?: string;
}

export async function createWithJournal(
	deps: KeyedCreateDeps,
	key: string,
	input: CreateTaskInput,
	requester?: string
): Promise<KeyedCreateOutcome> {
	assertIdempotencyKey(key);
	const { journal } = deps;
	const fingerprint = fingerprintOf(input, requester);
	const { operationId } = deps;
	const begun = journal.begin(key, fingerprint, operationId);
	let recreated = false;
	// The task this very operation made (a redelivery): the stamped create answers it again, as the first time.
	const own = operationId !== undefined && begun.kind === 'created' && begun.taskId === derivedTaskId(operationId);
	if (begun.kind === 'created' && !own) {
		try {
			return { task: await deps.get(begun.taskId), duplicate: true, recreated: false };
		} catch (error) {
			// The task of the first attempt is gone (deleted, or renumbered by a finished migration): make it again, and say so.
			if (!(error instanceof TaskNotFoundError)) throw error;
			journal.restart(key, fingerprint, operationId);
			recreated = true;
		}
	}
	let task: VersionedRecord;
	try {
		task = await deps.create();
	} catch (error) {
		// The task exists (only a later part failed): a repeat answers it and completes it.
		if (error instanceof PartialCreateError) journal.complete(key, error.taskId);
		else if (certainlyNotApplied(error)) journal.forget(key);
		throw error;
	}
	try {
		journal.complete(key, task.id);
	} catch (error) {
		throw new IdempotencyJournalError(
			`the task ${task.id} WAS created, but the idempotency journal could not record it: ${error instanceof Error ? error.message : String(error)}`,
			`Use the task ${task.id}. Repeating this key will say the attempt is in doubt; use a new key for another task.`
		);
	}
	return { task, duplicate: false, recreated };
}
