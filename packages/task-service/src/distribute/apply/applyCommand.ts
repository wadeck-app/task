// The deterministic applier of a replicated command (`task apply <op>`): every node runs the same command in log order and must reach
// the same state. Nothing here reads the system clock, a random source or the OS user: time, ids and actor come from the log.
import { createHash } from 'node:crypto';
import { TaskClaimedError, TaskNotFoundError } from '@wadeck-app/task-core';
import type { TaskServiceContext } from '../../context/context.js';
import type { TaskEvent } from '../../events/events.js';
import { TaskServiceError } from '../../errors.js';
import { claimTask } from '../../tasks/taskClaim.js';
import { createTask } from '../../tasks/createTask.js';

/** The apply-schema number every replicated command carries. Raised when the meaning of an operation changes. */
export const APPLY_SCHEMA = 1;

/** The operations of the catalogue. */
export const APPLY_OPERATIONS = ['new', 'claim'] as const;
export type ApplyOperation = (typeof APPLY_OPERATIONS)[number];

/** A command this node cannot apply (or refuses): the log entry is reported as failed with this message. */
export class ApplyError extends TaskServiceError {}

/** What the log says about the entry (the `MACHINE_LOG_*` variables). */
export interface ApplyEnv {
	index: number;
	proposalId: string;
	/** The instant of the entry, ISO. */
	at: string;
	/** Who proposed it (authenticated). The actor of every change. */
	proposer: string;
	/** This node. */
	self: string;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
	const value = env[name];
	if (value === undefined || value.trim() === '') {
		throw new ApplyError(
			`${name} is not set: task apply runs only as the applier of a machine distribute entry`,
			'Run it through machine distribute (the alias <@task>), never by hand.'
		);
	}
	return value;
}

/** Reads the entry from the environment; every missing or invalid value is an error naming the variable. */
export function readApplyEnv(env: NodeJS.ProcessEnv): ApplyEnv {
	const index = Number(required(env, 'MACHINE_LOG_INDEX'));
	if (!Number.isInteger(index) || index < 0) {
		throw new ApplyError(`MACHINE_LOG_INDEX is not a whole number: ${env.MACHINE_LOG_INDEX ?? ''}`, 'Update machine on this node.');
	}
	const seconds = Number(required(env, 'MACHINE_LOG_AT'));
	if (!Number.isFinite(seconds) || seconds <= 0) {
		throw new ApplyError(`MACHINE_LOG_AT is not an epoch in seconds: ${env.MACHINE_LOG_AT ?? ''}`, 'Update machine on this node.');
	}
	return {
		index,
		proposalId: required(env, 'MACHINE_LOG_PROPOSAL_ID'),
		at: new Date(seconds * 1000).toISOString(),
		proposer: required(env, 'MACHINE_LOG_PROPOSER'),
		self: required(env, 'MACHINE_LOG_SELF'),
	};
}

/** The id the task of a `new` entry gets on every node: 8 base-36 characters derived from the proposal. */
export function derivedTaskId(proposalId: string): string {
	const hex = createHash('sha256').update(`task-apply:new:${proposalId}`).digest('hex').slice(0, 16);
	return BigInt(`0x${hex}`).toString(36).padStart(8, '0').slice(0, 8);
}

/** Refuses a schema number this build does not know: cause and fix, never a guess. */
export function assertKnownSchema(schema: number): void {
	if (schema !== APPLY_SCHEMA) {
		throw new ApplyError(
			`unknown apply schema ${String(schema)} (this node's task applies schema ${String(APPLY_SCHEMA)})`,
			schema > APPLY_SCHEMA
				? 'Update task on this node (task cli update), then replay the entry. Every node must run the new task before a new schema is used.'
				: 'The entry comes from an older task than this node understands: nothing applied; ask its proposer to update task.'
		);
	}
}

export interface ApplyInput {
	op: string;
	schema: number;
	/** Operation arguments from the command text (typed words). */
	args: { task?: string; minutes?: number };
	/** The stdin body of the entry, parsed JSON (free text travels here). */
	body?: unknown;
}

export interface ApplyResult {
	op: ApplyOperation;
	taskId: string;
	/** True when the state already held the effect (a re-run after a crash): nothing was written. */
	alreadyApplied: boolean;
	/** Raised only when this node is the proposer (the others replay silently). */
	events: TaskEvent[];
}

function bodyText(body: unknown): { title?: string; description?: string } {
	if (typeof body !== 'object' || body === null || Array.isArray(body)) {
		throw new ApplyError('the body of "new" is not a JSON object', 'Send {"title": "...", "description": "..."} on stdin.');
	}
	const record = body as Record<string, unknown>;
	for (const key of Object.keys(record)) {
		if (key !== 'title' && key !== 'description') {
			throw new ApplyError(`unknown field "${key}" in the body of "new"`, 'Only title and description exist in apply schema 1.');
		}
		if (typeof record[key] !== 'string') {
			throw new ApplyError(`"${key}" in the body of "new" is not a string`, 'Send text.');
		}
	}
	return {
		...(record.title === undefined ? {} : { title: record.title as string }),
		...(record.description === undefined ? {} : { description: record.description as string }),
	};
}

/**
 * Applies one entry. `ctx` must have been opened with `now` = the entry's instant. Idempotent by state: a re-run finds the effect
 * and writes nothing.
 */
export async function applyCommand(ctx: TaskServiceContext, env: ApplyEnv, input: ApplyInput): Promise<ApplyResult> {
	assertKnownSchema(input.schema);
	if (ctx.store.kind !== 'local') {
		throw new ApplyError(
			`task apply works on a local project only (this one is ${ctx.store.kind})`,
			'Replicate a project whose storage is local on every node.'
		);
	}
	const silent = env.self !== env.proposer;
	switch (input.op) {
		case 'new': {
			const id = derivedTaskId(env.proposalId);
			const text = bodyText(input.body);
			const known = await ctx.store.findByPrefix(id).catch((error: unknown) => {
				if (error instanceof TaskNotFoundError) return undefined;
				throw error;
			});
			if (known !== undefined && known.id === id) {
				return { op: 'new', taskId: id, alreadyApplied: true, events: [] };
			}
			const created = await createTask(ctx, { ...text, requester: env.proposer }, { id });
			return { op: 'new', taskId: id, alreadyApplied: false, events: silent ? [] : created.events };
		}
		case 'claim': {
			if (input.args.task === undefined) {
				throw new ApplyError('"claim" needs --task <id>', 'The typed command is: task apply claim --schema 1 --task <id>.');
			}
			const found = await ctx.store.resolve(input.args.task);
			// Same proposer already holds it: the effect is there (a lease run out by now still means "this entry was applied").
			if (found.assignee === env.proposer) {
				return { op: 'claim', taskId: found.id, alreadyApplied: true, events: [] };
			}
			try {
				const claimed = await claimTask(ctx, {
					id: found.id,
					assignee: env.proposer,
					now: new Date(env.at),
					...(input.args.minutes === undefined ? {} : { leaseMinutes: input.args.minutes }),
				});
				return { op: 'claim', taskId: found.id, alreadyApplied: false, events: silent ? [] : claimed.events };
			} catch (error) {
				if (error instanceof TaskClaimedError) {
					throw new ApplyError(
						`task ${found.id} is already claimed by ${found.assignee ?? 'another worker'}`,
						'The first claim of the log wins; this entry is refused on every node.'
					);
				}
				throw error;
			}
		}
		default:
			throw new ApplyError(
				`unknown operation "${input.op}" (known: ${APPLY_OPERATIONS.join(', ')})`,
				'Update task on this node (task cli update) if the entry comes from a newer task.'
			);
	}
}
