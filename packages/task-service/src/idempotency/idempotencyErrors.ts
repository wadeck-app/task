import { IDEMPOTENCY_KEY_MAX, IDEMPOTENCY_KEY_MIN } from '@wadeck-app/task-core';

import { TaskServiceError } from '../errors.js';

/** The key is not usable (length or characters): nothing was created. */
export class InvalidIdempotencyKeyError extends TaskServiceError {
	constructor(problem: string) {
		super(
			problem,
			`Give ${IDEMPOTENCY_KEY_MIN} to ${IDEMPOTENCY_KEY_MAX} letters, digits or . _ : - (a UUID works), the same one each time you repeat the same create.`
		);
	}
}

/** The key already created a task with other content: the first task is never returned for a different request. */
export class IdempotencyKeyReuseError extends TaskServiceError {
	constructor(
		readonly taskId: string | undefined,
		readonly at: string
	) {
		super(
			`this idempotency key was already used (${at}) for a different task${taskId === undefined ? '' : ` (${taskId})`}`,
			'Use a NEW key for a new task; repeat the same key only to retry the SAME create (same text, same parent, same files).'
		);
	}
}

/** An earlier attempt with this key started and never recorded its end: the task may or may not exist. Nothing was created now. */
export class IdempotencyUncertainError extends TaskServiceError {
	constructor(readonly at: string) {
		super(
			`an earlier create with this idempotency key started at ${at} and its end was never recorded: the task may exist (a lost answer, a crash between the storage and the journal)`,
			'Check with "task list --fresh" whether the task is there; if it is, use it; if it is not, create it again with a NEW key. Nothing is created again with this key.'
		);
	}
}

/** The journal file cannot be read, is damaged, or is full: a keyed create is refused rather than made without its safety. */
export class IdempotencyJournalError extends TaskServiceError {
	constructor(message: string, hint: string) {
		super(message, hint);
	}
}
