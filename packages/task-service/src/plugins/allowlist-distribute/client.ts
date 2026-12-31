// The port to the layer that delivers a write to every machine. The one implementation is `product.ts`; tests give a fake.
import type { MachineReport, MessageFile } from '@wadeck-app/task-core';

import type { CheckLine } from '../kinds.js';

/** One bounded line without control characters, for a text another machine or program wrote. */
export function oneLine(text: string, max = 300): string {
	return [...text.slice(0, max)].map(c => (c < ' ' || c === '\u007f' ? ' ' : c)).join('');
}

export interface DistributionMessage {
	command: string;
	stdin: string;
	/** The files of the message, under their declared names. */
	files?: MessageFile[];
}

export type Submission =
	/** Handed over, nobody waited: not applied. */
	{ kind: 'submitted'; id: string } | { kind: 'answered'; id: string; complete: boolean; machines: MachineReport[] };

export interface SubmitOptions {
	wait: boolean;
	/** Called with the id as soon as the write was taken, before anything is waited for. */
	onSubmitted?: (id: string) => void;
	/** Told each warning about the write, once, as soon as it is known. A warning is never a result: the outcome stays what it is. */
	onWarning?: (warning: string) => void;
}

export interface DistributionClient {
	/**
	 * Sends one message and, unless `wait` is false, waits for the machines. Never a timeout of ours. Throws
	 * DistributionUnavailableError (nothing was submitted) or WriteOutcomeUnknownError.
	 */
	submit(message: DistributionMessage, options: SubmitOptions): Promise<Submission>;
	/** What `task storage check` says about the client, without sending anything. */
	check(): CheckLine[];
	/** The stopped queue of the actor on THIS machine, or why it cannot be asked. Never throws. */
	queueWarnings(): Promise<CheckLine[]>;
}
