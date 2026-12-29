// Every fact about the product that distributes the writes is HERE and nowhere else: its SDK, the actor name, its commands, its
// allow manifest format. This is the only file of the repository that imports the SDK (architecture rule).
import { distribute } from '@wadeck-app/machine-distribute-client';

import { ACTOR_OPERATIONS, DistributionUnavailableError, WriteOutcomeUnknownError } from '@wadeck-app/task-core';

import type { DistributionClient, DistributionMessage, Submission, SubmitOptions } from './client.js';

/** The name of task's actor: one queue per actor on each machine. */
export const ACTOR_NAME = 'task';

/**
 * The published SDK (2026.12.29-689) has no `actor` option: a `distribute()` call runs its text as a SHELL command on every
 * machine. So nothing is sent until a release of the SDK carries the actor; flip this with the version that does, after checking
 * the name of its option.
 */
const SDK_SENDS_ACTOR = false;

const NO_ACTOR =
	'the installed @wadeck-app/machine-distribute-client cannot address an actor (distribute() has no actor option): sending would run the text as a shell command on every machine';
const NO_ACTOR_FIX =
	'This version of task cannot send a distributed write. Reads work. To write now, set the storage of the project back to the wrapped one (on every machine that writes); otherwise wait for a task release that supports actors.';

/** The advice for a stopped queue and for a write whose outcome is not known. */
export const BLOCKED_FIX = (id: string): string =>
	`Fix the cause on that machine, then: machine distribute retry ${ACTOR_NAME} ${id} (or give it up: machine distribute skip ${ACTOR_NAME} ${id}, the write is then never applied there). State: machine distribute status.`;
export const UNKNOWN_FIX = (id: string | undefined): string =>
	`Read what happened first: ${id === undefined ? 'machine distribute status' : `machine distribute result ${id}`}, then task show / task list --fresh. Repeat a create only with the same --idempotency-key.`;

/** The SDK call as this file uses it (the actor option included). */
export type DistributeCall = (
	command: string,
	options: { stdin?: string; actor?: string; signal?: AbortSignal; onSubmitted?: (id: string) => void }
) => Promise<{
	id: string;
	complete: boolean;
	machines: readonly { machine: string; state: string; reason?: string; fix?: string }[];
}>;

/** The codes of a failure after which nothing can have been submitted, when no id was given. */
const NOT_SUBMITTED = new Set([
	'daemon-not-running',
	'daemon-too-old',
	'sdk-too-old',
	'not-allowed',
	'command-too-large',
	'invalid-command',
	'starting',
	'invalid-request',
	'precheck-failed',
	'submit-failed',
	'protocol-missing',
	'protocol-invalid',
	'daemon-auth',
]);

interface SdkFailure {
	code?: string;
	fix?: string;
	id?: string;
}

function failureOf(error: unknown, submittedId: string | undefined): Error {
	const { code, fix, id = submittedId } = (error ?? {}) as SdkFailure;
	const reason = error instanceof Error ? error.message : String(error);
	if (id === undefined && code !== undefined && NOT_SUBMITTED.has(code)) {
		const also =
			code === 'not-allowed'
				? ` The patterns to sign are printed by: task storage manifest (then machine batch-allow <machine> --manifest <file>).`
				: '';
		return new DistributionUnavailableError(reason, `${fix ?? 'Run machine status.'}${also}`);
	}
	return new WriteOutcomeUnknownError(id, reason, `${fix === undefined ? '' : `${fix}. `}${UNKNOWN_FIX(id)}`);
}

export function createDistributionClient(
	sdk: { distribute?: DistributeCall; sendsActor?: boolean } = {}
): DistributionClient {
	const call: DistributeCall = sdk.distribute ?? (distribute as DistributeCall);
	const sendsActor = sdk.sendsActor ?? SDK_SENDS_ACTOR;
	return {
		check: () =>
			sendsActor
				? [
						{
							name: 'client',
							status: 'ok',
							text: `writes are sent to the actor "${ACTOR_NAME}" of every machine (the daemon is asked at the first write)`,
						},
					]
				: [{ name: 'client', status: 'error', text: NO_ACTOR, fix: NO_ACTOR_FIX }],

		async submit(message: DistributionMessage, { wait, onSubmitted }: SubmitOptions): Promise<Submission> {
			if (!sendsActor) throw new DistributionUnavailableError(NO_ACTOR, NO_ACTOR_FIX);
			// Not waiting = giving up right after the submission; the command itself is never cancelled.
			const giveUp = new AbortController();
			let submittedId: string | undefined;
			try {
				const result = await call(message.command, {
					stdin: message.stdin,
					actor: ACTOR_NAME,
					signal: giveUp.signal,
					onSubmitted: id => {
						submittedId = id;
						onSubmitted?.(id);
						if (!wait) giveUp.abort();
					},
				});
				return {
					kind: 'answered',
					id: result.id,
					complete: result.complete,
					machines: result.machines.map(({ machine, state, reason, fix }) => ({
						machine,
						state,
						...(reason === undefined ? {} : { reason }),
						...(fix === undefined ? {} : { fix }),
					})),
				};
			} catch (error) {
				if (!wait && submittedId !== undefined && (error as SdkFailure).code === 'aborted') {
					return { kind: 'submitted', id: submittedId };
				}
				throw failureOf(error, submittedId);
			}
		},
	};
}

// ---- the allow manifest (`machine batch-allow`, format v1) ----

export interface AllowManifest {
	v: 1;
	name: string;
	tool: string;
	entries: {
		id: string;
		text: string;
		why: string;
		actor: string;
		for: 'permanent';
		stdin: { format: 'json'; chars: string[]; max: string };
	}[];
}

/**
 * The patterns task needs, one per operation: permanent, for the actor only, every variable part typed. The payload is open JSON
 * (the actor validates each field itself).
 */
export function distributionManifest(version: string): AllowManifest {
	return {
		v: 1,
		name: 'task actor',
		tool: `task ${version}`,
		entries: ACTOR_OPERATIONS.map(operation => ({
			id: operation.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`),
			text: `task ${operation} -v <schema:int(1,999)> -c <config:hexid(12)> -p <project:name(dot,max=128)>`,
			why: `task: apply "${operation}" on this machine`,
			actor: ACTOR_NAME,
			for: 'permanent',
			stdin: { format: 'json', chars: ['utf8-text', 'json'], max: '64k' },
		})),
	};
}
