// The imposed identity of one write operation (storage plugins design, "Idempotence"): its id, its time and its author. A storage that
// declares `imposedStamps` derives every id and timestamp of the write from it, so the same operation replayed ends the same.
import * as crypto from 'node:crypto';

export interface OperationStamp {
	/** Unique per operation; {@link OPERATION_ID_PATTERN} (it ends up in file names). */
	id: string;
	/** ISO 8601 instant of the operation: every timestamp the write stores. */
	at: string;
	/** Who proposed it: the author of a comment that names none. */
	author?: string;
	/**
	 * The message was written under the previous schema of an assignment operation: apply it with the rules of that schema, where the
	 * responsible person and the claim of a worker were apart, so that every node ends the same whenever it applies it.
	 */
	legacyAssignment?: boolean;
}

export const OPERATION_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
/** An id a stamped write is given (task, parent, link target, comment): a name, never a path. */
export const IMPOSED_TARGET_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** A stamp, or an id given with one, that a storage refuses before anything is written. */
export class InvalidOperationStampError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'InvalidOperationStampError';
	}
}

export function checkOperationStamp(stamp: OperationStamp): void {
	if (!OPERATION_ID_PATTERN.test(stamp.id)) {
		throw new InvalidOperationStampError(
			`invalid operation id ${JSON.stringify(stamp.id)}: it must match ${String(OPERATION_ID_PATTERN)}. Nothing was written.`
		);
	}
	const time = Date.parse(stamp.at);
	if (Number.isNaN(time) || new Date(time).toISOString() !== stamp.at) {
		throw new InvalidOperationStampError(
			`invalid operation time ${JSON.stringify(stamp.at)}: give an ISO 8601 instant such as 2027-01-01T10:00:00.000Z. Nothing was written.`
		);
	}
}

export function checkImposedTargets(ids: readonly string[]): void {
	const bad = ids.find(id => !IMPOSED_TARGET_PATTERN.test(id));
	if (bad !== undefined) {
		throw new InvalidOperationStampError(
			`invalid id ${JSON.stringify(bad)}: a replayed operation takes full ids matching ${String(IMPOSED_TARGET_PATTERN)}. Nothing was written.`
		);
	}
}

// THE derivation of ids from an operation id: frozen (a change would make a replay create a second task or comment).
function derivedId(operationId: string, what: 'task' | 'comment', length: number): string {
	const hex = crypto.createHash('sha256').update(`${what}:${operationId}`).digest('hex');
	return BigInt(`0x${hex}`).toString(36).padStart(length, '0').slice(-length);
}

export const derivedTaskId = (operationId: string): string => derivedId(operationId, 'task', 8);
export const derivedCommentId = (operationId: string): string => derivedId(operationId, 'comment', 6);
