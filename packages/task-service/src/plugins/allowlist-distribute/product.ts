// Every fact about the product that distributes the writes is HERE and nowhere else: its SDK, the actor name, its commands, its
// allow manifest format. This is the only file of the repository that imports the SDK (architecture rule).
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { actorQueues, distribute } from '@wadeck-app/machine-distribute-client';

import {
	ACTOR_INPUT_MAX_BYTES,
	ACTOR_OPERATIONS,
	DistributionUnavailableError,
	WriteOutcomeUnknownError,
	actorWireFields,
} from '@wadeck-app/task-core';
import type { ActorWireField, MachineReport } from '@wadeck-app/task-core';

import type { CheckLine } from '../kinds.js';
import { oneLine } from './client.js';
import type { DistributionClient, DistributionMessage, Submission, SubmitOptions } from './client.js';

/** The name of task's actor: one queue per actor on each machine. */
export const ACTOR_NAME = 'task';

/** The advice for a stopped queue and for a write whose outcome is not known. */
export const BLOCKED_FIX = (id: string): string =>
	`Fix the cause on that machine, then: machine distribute retry ${ACTOR_NAME} ${id} (or give it up: machine distribute skip ${ACTOR_NAME} ${id}, the write is then never applied there). State: machine distribute status.`;
export const UNAVAILABLE_FIX =
	'The message is delivered again by itself once the actor is available there (the next message or a restart of the daemon; sooner: machine distribute retry task). State: machine distribute status.';
export const UNKNOWN_FIX = (id: string | undefined): string =>
	`Read what happened first: ${id === undefined ? 'machine distribute status' : `machine distribute result ${id}`}, then task show / task list --fresh. Repeat a create only with the same --idempotency-key.`;

/** The SDK calls as this file uses them. */
export type DistributeCall = (
	command: string,
	options: {
		stdin?: string;
		actor?: string;
		attachments?: { path: string; name: string }[];
		signal?: AbortSignal;
		onSubmitted?: (id: string, warnings?: readonly string[]) => void;
	}
) => Promise<{ id: string; complete: boolean; machines: readonly MachineReport[]; warnings?: readonly string[] }>;

export type ActorQueuesCall = () => Promise<
	readonly {
		actor: string;
		queued: number;
		head?: { id: string };
		phase?: string;
		block?: { reason: string };
		unavailableReason?: string;
		error?: string;
	}[]
>;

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
	'attachments-need-actor',
	'attachment-invalid',
	'attachments-too-large',
	'attachment-store-full',
	'attachments-unsupported',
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

/**
 * The SDK takes paths: the bytes are written to a private temp folder, which the daemon has copied once the call returns.
 * Their file names say nothing; the declared name travels apart.
 */
function stageFiles(files: NonNullable<DistributionMessage['files']>): {
	attachments: { path: string; name: string }[];
	remove: () => void;
} {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'task-attach-'));
	const remove = (): void => fs.rmSync(folder, { recursive: true, force: true });
	try {
		const attachments = files.map(({ name, bytes }, index) => {
			const file = path.join(folder, String(index));
			fs.writeFileSync(file, bytes, { mode: 0o600 });
			return { path: file, name };
		});
		return { attachments, remove };
	} catch (error) {
		remove();
		throw error;
	}
}

/** What a queue of the actor says that the user must hear; a queue at work says nothing. */
function queueLine(queue: Awaited<ReturnType<ActorQueuesCall>>[number]): CheckLine | undefined {
	const id = queue.head?.id ?? '?';
	const waiting = `${queue.queued} message(s) waiting on this machine`;
	const line = (text: string, fix: string): CheckLine => ({ name: 'queue', status: 'warn', text, fix });
	if (queue.error !== undefined)
		return line(
			`the queue of the actor cannot be used: ${oneLine(queue.error)}`,
			'State: machine distribute status.'
		);
	if (queue.phase === 'blocked')
		return line(
			`the queue of the actor is BLOCKED on ${id} (${oneLine(queue.block?.reason ?? 'no reason')}), ${waiting}`,
			BLOCKED_FIX(id)
		);
	if (queue.phase === 'unavailable')
		return line(
			`the actor is unavailable (${oneLine(queue.unavailableReason ?? 'no reason')}), ${waiting}`,
			UNAVAILABLE_FIX
		);
	return undefined;
}

export function createDistributionClient(
	sdk: { distribute?: DistributeCall; actorQueues?: ActorQueuesCall } = {}
): DistributionClient {
	const call: DistributeCall = sdk.distribute ?? (distribute as DistributeCall);
	const queues: ActorQueuesCall = sdk.actorQueues ?? actorQueues;
	return {
		check: () => [
			{
				name: 'client',
				status: 'ok',
				text: `writes are sent to the actor "${ACTOR_NAME}" of every machine`,
			},
		],

		async queueWarnings(): Promise<CheckLine[]> {
			try {
				return (await queues())
					.filter(queue => queue.actor === ACTOR_NAME)
					.flatMap(queue => queueLine(queue) ?? []);
			} catch (error) {
				const { fix } = (error ?? {}) as SdkFailure;
				const reason = error instanceof Error ? error.message : String(error);
				return [
					{
						name: 'queue',
						status: 'error',
						text: `the daemon of this machine cannot be asked, writes cannot be sent: ${oneLine(reason)}`,
						fix: fix ?? 'Run machine status.',
					},
				];
			}
		},

		async submit(
			message: DistributionMessage,
			{ wait, onSubmitted, onWarning }: SubmitOptions
		): Promise<Submission> {
			// Not waiting = giving up right after the submission; the command itself is never cancelled.
			const giveUp = new AbortController();
			let submittedId: string | undefined;
			// The SDK gives them at the submission and again in the answer.
			const told = new Set<string>();
			const warn = (warnings: readonly string[] = []): void => {
				for (const warning of warnings) {
					if (told.has(warning)) continue;
					told.add(warning);
					// Long enough for the fix, which comes last.
					onWarning?.(oneLine(warning, 1000));
				}
			};
			const staged = message.files === undefined ? undefined : stageFiles(message.files);
			try {
				const result = await call(message.command, {
					stdin: message.stdin,
					...(staged === undefined ? {} : { attachments: staged.attachments }),
					actor: ACTOR_NAME,
					signal: giveUp.signal,
					onSubmitted: (id, warnings) => {
						submittedId = id;
						onSubmitted?.(id);
						warn(warnings);
						if (!wait) giveUp.abort();
					},
				});
				warn(result.warnings);
				return {
					kind: 'answered',
					id: result.id,
					complete: result.complete,
					machines: result.machines.map(({ machine, state, reason, fix, blockedOn, self }) => ({
						machine,
						state,
						...(reason === undefined ? {} : { reason }),
						...(fix === undefined ? {} : { fix }),
						...(blockedOn === undefined ? {} : { blockedOn }),
						...(self === undefined ? {} : { self }),
					})),
				};
			} catch (error) {
				if (!wait && submittedId !== undefined && (error as SdkFailure).code === 'aborted') {
					return { kind: 'submitted', id: submittedId };
				}
				throw failureOf(error, submittedId);
			} finally {
				staged?.remove();
			}
		},
	};
}

// ---- the allow manifest (`machine batch-allow`, format v1) ----

/** A field of the closed payload list of an entry (`stdin.fields`). */
export interface AllowField {
	key: string;
	type:
		| { kind: 'name' }
		| { kind: 'text'; max: number }
		| { kind: 'enum'; values: string[] }
		| { kind: 'int'; min: number; max: number }
		| { kind: 'list'; max: number; fields: AllowField[] };
	optional?: true;
}

function allowField(field: ActorWireField): AllowField {
	const type = ((): AllowField['type'] => {
		switch (field.kind) {
			case 'id':
				return { kind: 'name' };
			case 'text':
			case 'jsonText':
				return { kind: 'text', max: field.max };
			case 'enum':
				return { kind: 'enum', values: [...field.values] };
			case 'int':
				return { kind: 'int', min: field.min, max: field.max };
			case 'flag':
				return { kind: 'enum', values: ['true', 'false'] };
			case 'idList':
				return { kind: 'list', max: field.max, fields: [{ key: 'id', type: { kind: 'name' } }] };
		}
	})();
	return { key: field.key, type, ...(field.optional ? { optional: true as const } : {}) };
}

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
		stdin: { format: 'json'; chars: string[]; max: string; fields: AllowField[] };
	}[];
}

/**
 * The patterns task needs, one per operation: permanent, for the actor only, every variable part typed, the payload a closed
 * field list derived from the operation catalogue. `-c` and `-p` stay typed: the hash changes with the config, and one entry per
 * project would pass the 50 entries of a manifest.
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
			stdin: {
				format: 'json',
				chars: ['utf8-text', 'json'],
				max: `${ACTOR_INPUT_MAX_BYTES / 1024}k`,
				fields: actorWireFields(operation).map(allowField),
			},
		})),
	};
}
