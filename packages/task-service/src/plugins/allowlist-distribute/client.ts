// The port to the layer that delivers a write to every machine. The one implementation is `product.ts`; tests give a fake.
import type { MachineReport } from '@wadeck-app/task-core';

import type { CheckLine } from '../kinds.js';

export interface DistributionMessage {
	command: string;
	stdin: string;
}

export type Submission =
	/** Handed over, nobody waited: not applied. */
	{ kind: 'submitted'; id: string } | { kind: 'answered'; id: string; complete: boolean; machines: MachineReport[] };

export interface SubmitOptions {
	wait: boolean;
	/** Called with the id as soon as the write was taken, before anything is waited for. */
	onSubmitted?: (id: string) => void;
}

export interface DistributionClient {
	/**
	 * Sends one message and, unless `wait` is false, waits for the machines. Never a timeout of ours. Throws
	 * DistributionUnavailableError (nothing was submitted) or WriteOutcomeUnknownError.
	 */
	submit(message: DistributionMessage, options: SubmitOptions): Promise<Submission>;
	/** What `task storage check` says about the client, without sending anything. */
	check(): CheckLine[];
}
