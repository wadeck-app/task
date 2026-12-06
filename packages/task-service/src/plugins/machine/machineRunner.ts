// The seam between the machine transport and the `machine` CLI: ONE call = one `machine run` of the allow-listed command with the request
// on its stdin. The transport knows no process; the real implementation (nodeMachineRunner.ts) spawns the `machine` binary, tests inject a
// fake. Nothing here ever carries the content of a request outside the `stdin` field: it is not logged, not put in an error.
import type { BatchAllowSupport } from '../kinds.js';
import type { MachineShell } from './machineCommand.js';

/** One call of `machine run`. Every text but `stdin` has been validated by machineCommand.ts. */
export interface MachineCall {
	peer: string;
	shell?: MachineShell | undefined;
	/** `never`: `--no-wake`, the peer is not woken. `auto`: what `machine` does by itself (it wakes a peer configured for Wake-on-LAN that is unreachable). */
	wake: 'auto' | 'never';
	/** The command string for the peer (one argument). */
	command: string;
	/** The request, as JSON text, for the stdin of the command. */
	stdin: string;
	timeoutMs: number;
	/**
	 * Set only by a check the user runs: a command the peer does not allow yet is HELD for its owner to approve (`--wait`, no `--no-wait`)
	 * for `waitSeconds`, with `why` shown in the request. Absent = every ordinary operation: refused at once with the entry to create.
	 * Honoured only when the installed machine CLI carries the input declaration (the held request then shows the declared rule, never one
	 * derived from the payload); on an older one the call stays `--no-wait`.
	 */
	approval?: { waitSeconds: number; why: string };
}

/**
 * The codes of the `machine run --json` document (machine repo, run-log.md "machine run --json shape": stable, never renamed, a new case
 * adds a string at the end). `ok` and the `timeout` of a result are not failures and never reach {@link MachineOutcome} as `failed`.
 */
export const MACHINE_RUN_CODES = [
	'ok',
	'timeout',
	'refused:not-allowed',
	'refused:input-not-allowed',
	'refused:input-too-large',
	'refused:input-chars',
	'refused:input-format',
	'refused:input-declaration-missing',
	'refused:other',
	'refused:deny-listed',
	'denied',
	'target-too-old',
	'unreachable',
	'unknown-machine',
	'usage',
	'failed',
] as const;
export type MachineRunCode = (typeof MACHINE_RUN_CODES)[number];

/** What came back. A failure or a refusal of `machine` itself is `failed`: with the `code` of its JSON document when it printed one (every machine with the stdin channel does), else only its plain text (an older machine: exit 255, no JSON). */
export type MachineOutcome =
	| {
			kind: 'ran';
			/** The exit code of the command on the peer; null when it was killed there. */
			exitCode: number | null;
			stdout: string;
			stderr: string;
			timedOut: boolean;
			/** The output went over the 1 MiB `machine run` keeps. */
			truncated: boolean;
	  }
	| {
			kind: 'failed';
			/** The human sentence (the `message` of the document) or the stderr text. */
			stderr: string;
			/** The code of the document as printed: a string this code may not know (a newer machine), never validated away. */
			code?: string;
			/** The raw reason of the target of a refusal. */
			reason?: string;
			/**
			 * Whether this call carried the input declaration (`--stdin-format ...`): `unsupported` = the installed machine CLI predates it
			 * (only `--stdin -` was sent), so a first request cannot be held for approval and the entry has to exist before.
			 */
			inputDeclaration?: 'sent' | 'unsupported';
	  }
	| { kind: 'timeout' };

export interface MachineRunner {
	run(call: MachineCall): Promise<MachineOutcome>;
	/** Whether the machine CLI of this computer has `batch-allow` (its local help; contacts nothing). Absent: the runner cannot tell. */
	detectBatchAllow?(): Promise<BatchAllowSupport>;
}

/** What a `failed` text of `machine run` says, read from its words (the CLI has no code for it: refusals and unreachable peers are both 255). */
export type MachineFailureKind = 'refused' | 'unreachable' | 'other';

export function classifyMachineFailure(stderr: string): MachineFailureKind {
	if (/\brefused by\b/i.test(stderr)) return 'refused';
	if (/could not connect|no answer|did not answer|unreachable/i.test(stderr)) return 'unreachable';
	return 'other';
}

/** The first non-empty line of a text, at most `max` characters: what an error message quotes of the stderr of another program. */
export function firstLine(text: string, max = 300): string {
	const line = text
		.split(/\r?\n/)
		.map(part => part.trim())
		.find(part => part !== '');
	if (line === undefined) return '';
	return line.length > max ? `${line.slice(0, max - 3)}...` : line;
}
