// What a distributed write can end with besides success. None of them is a success, none is retried by task.

/** One machine of the answer: its state and the (bounded) reason it gave. */
export interface MachineReport {
	machine: string;
	state: string;
	reason?: string;
	fix?: string;
	/** `blocked` and `unavailable`: the message at the head of the queue. */
	blockedOn?: string;
	/** Whether this is the calling machine; absent when the daemon does not say. */
	self?: boolean;
}

const lines = (machines: readonly MachineReport[]): string =>
	machines.map(m => `${m.machine}: ${m.state}${m.reason === undefined ? '' : ` (${m.reason})`}`).join('; ');

/** Nothing was submitted: fix the cause and run the command again. */
export class DistributionUnavailableError extends Error {
	constructor(
		message: string,
		readonly hint: string
	) {
		// The message of the product may already end with the sentence, or with a full stop.
		super(`${message.replace(/\.?\s*(Nothing was submitted)?\.*$/, '')}. Nothing was submitted.`);
		this.name = 'DistributionUnavailableError';
	}
}

/** `--no-wait`: the write was handed over and nobody waited for it. It is NOT applied. */
export class WriteSubmittedError extends Error {
	readonly hint: string;

	constructor(
		readonly operationId: string,
		hint: string
	) {
		super(`SUBMITTED, not applied: the write ${operationId} was sent and its outcome was not waited for`);
		this.name = 'WriteSubmittedError';
		this.hint = hint;
	}
}

/** Nobody knows whether the write was applied. */
export class WriteOutcomeUnknownError extends Error {
	readonly hint: string;

	constructor(
		readonly operationId: string | undefined,
		reason: string,
		hint: string,
		readonly machines: readonly MachineReport[] = []
	) {
		super(
			`UNKNOWN outcome of the write${operationId === undefined ? '' : ` ${operationId}`}: ${reason}. It may have been applied: do not resubmit blindly${machines.length === 0 ? '' : ` [${lines(machines)}]`}`
		);
		this.name = 'WriteOutcomeUnknownError';
		this.hint = hint;
	}
}

/** A machine's queue is stopped on this message: not applied there yet, it may be after a retry. */
export class WriteBlockedError extends Error {
	constructor(
		readonly operationId: string,
		readonly machines: readonly MachineReport[],
		readonly hint: string
	) {
		super(
			`BLOCKED: the write ${operationId} is not applied yet and may apply after a retry, do not resend it [${lines(machines)}]`
		);
		this.name = 'WriteBlockedError';
	}
}

/** At least one machine failed, or some applied it and others refused it. */
export class DistributedWriteFailedError extends Error {
	constructor(
		readonly operationId: string,
		readonly machines: readonly MachineReport[],
		readonly divergence: boolean,
		readonly hint: string
	) {
		const appliedOn = machines.filter(m => m.state === 'applied').map(m => m.machine);
		super(
			`${divergence ? 'DIVERGENCE' : 'FAILED'}: the write ${operationId} did not end the same on every machine. Applied on: ${appliedOn.join(', ') || 'none'}. Do not resubmit blindly [${lines(machines)}]`
		);
		this.name = 'DistributedWriteFailedError';
	}

	get appliedOn(): string[] {
		return this.machines.filter(m => m.state === 'applied').map(m => m.machine);
	}
}

/**
 * Every machine that answered refused it: nothing changed on them. The reason is the one they gave. Machines asleep at submission
 * are named: they still receive the write.
 */
export class DistributedWriteRefusedError extends Error {
	constructor(
		readonly operationId: string,
		readonly machines: readonly MachineReport[]
	) {
		const reason = machines.find(m => m.reason !== undefined)?.reason ?? 'no reason given';
		const asleep = machines.filter(m => m.state === 'pending-delivered-on-wake').map(m => m.machine);
		const later =
			asleep.length === 0
				? ''
				: `. Asleep, not judged yet: ${asleep.join(', ')}. They receive the write when they wake and may apply it.`;
		super(`refused: ${reason}${later}`);
		this.name = 'DistributedWriteRefusedError';
	}
}
