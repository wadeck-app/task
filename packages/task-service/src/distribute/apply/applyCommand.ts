// The deterministic applier of a replicated command (`task apply <op>`): every node applies the same entries in the same order and must reach
// the same state. Nothing here reads the system clock, a random source, the OS user or any transport: time, id and actor are given.
import { createHash } from 'node:crypto';
import { TaskClaimedError, TaskNotFoundError } from '@wadeck-app/task-core';
import type { TaskServiceContext } from '../../context/context.js';
import type { TaskEvent } from '../../events/events.js';
import { TaskServiceError } from '../../errors.js';
import { addComment } from '../../tasks/comments.js';
import { claimTask } from '../../tasks/taskClaim.js';
import { createTask } from '../../tasks/createTask.js';

/** The apply-schema number every replicated command carries. Raised when the meaning of an operation changes. */
export const APPLY_SCHEMA = 1;

/** The operations of the catalogue. */
export const APPLY_OPERATIONS = ['new', 'claim', 'result'] as const;
export type ApplyOperation = (typeof APPLY_OPERATIONS)[number];

/** A command this node cannot apply (or refuses): the entry is reported as failed with this message. */
/** How an entry that was not applied ends: failed (something broke, may be retried), refused (the entry is wrong or loses, on every node), unsupported (this task does not know it: update it). */
export type ApplyOutcomeKind = 'failed' | 'refused' | 'unsupported';

export class ApplyError extends TaskServiceError {
	constructor(
		message: string,
		hint?: string,
		readonly outcome: ApplyOutcomeKind = 'failed'
	) {
		super(message, hint);
	}
}

/** What the caller knows about the entry. Generic: whatever carries the entry (a log, a queue, a script) maps its context onto these four. */
export interface ApplyEntry {
	entryId: string;
	/** The instant of the entry, ISO. */
	at: string;
	/** Who made the entry: the actor of every change (the claim holder, the requester). */
	actor: string;
	/** This node. */
	self: string;
}

/** The id the task of a `new` entry gets on every node: 8 base-36 characters derived from the entry id. */
export function derivedTaskId(entryId: string): string {
	const hex = createHash('sha256').update(`task-apply:new:${entryId}`).digest('hex').slice(0, 16);
	return BigInt(`0x${hex}`).toString(36).padStart(8, '0').slice(0, 8);
}

/** Refuses a schema number this build does not know: cause and fix, never a guess. */
export function assertKnownSchema(schema: number): void {
	if (schema !== APPLY_SCHEMA) {
		throw new ApplyError(
			`unknown apply schema ${String(schema)} (this node's task applies schema ${String(APPLY_SCHEMA)})`,
			schema > APPLY_SCHEMA
				? 'Update task on this node (task cli update), then replay the entry. Every node must run the new task before a new schema is used.'
				: 'The entry comes from an older task than this node understands: nothing applied; ask its actor to update task.',
			'unsupported'
		);
	}
}

export interface ApplyInput {
	op: string;
	schema: number;
	/** Operation arguments from the command text (typed words). */
	args: { task?: string; claimant?: string; minutes?: number; outcome?: string; worker?: string };
	/** The stdin body of the entry, parsed JSON (free text travels here). */
	body?: unknown;
}

export interface ApplyResult {
	op: ApplyOperation;
	taskId: string;
	/** True when the state already held the effect (a re-run after a crash): nothing was written. */
	alreadyApplied: boolean;
	/** Raised only when this node is the actor (the others replay silently). */
	events: TaskEvent[];
}

function bodyText(body: unknown): { title?: string; description?: string } {
	if (typeof body !== 'object' || body === null || Array.isArray(body)) {
		throw new ApplyError('the body of "new" is not a JSON object', 'Send {"title": "...", "description": "..."} on stdin.', 'refused');
	}
	const record = body as Record<string, unknown>;
	for (const key of Object.keys(record)) {
		if (key !== 'title' && key !== 'description') {
			throw new ApplyError(`unknown field "${key}" in the body of "new"`, 'Only title and description exist in apply schema 1.', 'refused');
		}
		if (typeof record[key] !== 'string') {
			throw new ApplyError(`"${key}" in the body of "new" is not a string`, 'Send text.', 'refused');
		}
	}
	return {
		...(record.title === undefined ? {} : { title: record.title as string }),
		...(record.description === undefined ? {} : { description: record.description as string }),
	};
}


/** The outcomes of a flow result (flow-request-format.md). */
export const RESULT_OUTCOMES = ['completed', 'failed', 'cancelled', 'refused'] as const;

interface ResultBody {
	comment: string;
	executionId?: string;
}

function resultBody(body: unknown): ResultBody {
	if (typeof body !== 'object' || body === null || Array.isArray(body)) {
		throw new ApplyError('the body of "result" is not a JSON object', 'Send {"comment": "...", "executionId": "..."} on stdin.', 'refused');
	}
	const record = body as Record<string, unknown>;
	for (const key of Object.keys(record)) {
		if (key !== 'comment' && key !== 'executionId') {
			throw new ApplyError(`unknown field "${key}" in the body of "result"`, 'Only comment and executionId exist in apply schema 1.', 'refused');
		}
		if (typeof record[key] !== 'string') throw new ApplyError(`"${key}" in the body of "result" is not a string`, 'Send text.', 'refused');
	}
	if (typeof record.comment !== 'string' || record.comment.length === 0 || record.comment.length > 2000) {
		throw new ApplyError('"comment" in the body of "result" must be 1 to 2000 characters', 'Shorten the text.', 'refused');
	}
	return { comment: record.comment, ...(typeof record.executionId === 'string' ? { executionId: record.executionId } : {}) };
}

/** The comment a flow result leaves on the task, the same text on every node. */
export function describeResult(outcome: string, worker: string, body: ResultBody): string {
	const run = body.executionId === undefined ? '' : ` (run ${body.executionId})`;
	return `Flow ${outcome} on ${worker}${run}: ${body.comment}`;
}
/**
 * Applies one entry. `ctx` must have been opened with `now` = the entry's instant. Idempotent by state: a re-run finds the effect
 * and writes nothing.
 */
export async function applyCommand(ctx: TaskServiceContext, env: ApplyEntry, input: ApplyInput): Promise<ApplyResult> {
	assertKnownSchema(input.schema);
	if (ctx.store.kind !== 'local') {
		throw new ApplyError(
			`task apply works on a local project only (this one is ${ctx.store.kind})`,
			'Replicate a project whose storage is local on every node.',
			'refused'
		);
	}
	const silent = env.self !== env.actor;
	switch (input.op) {
		case 'new': {
			const id = derivedTaskId(env.entryId);
			const text = bodyText(input.body);
			const known = await ctx.store.findByPrefix(id).catch((error: unknown) => {
				if (error instanceof TaskNotFoundError) return undefined;
				throw error;
			});
			if (known !== undefined && known.id === id) {
				return { op: 'new', taskId: id, alreadyApplied: true, events: [] };
			}
			const created = await createTask(ctx, { ...text, requester: env.actor }, { id });
			return { op: 'new', taskId: id, alreadyApplied: false, events: silent ? [] : created.events };
		}
		case 'claim': {
			if (input.args.task === undefined) {
				throw new ApplyError('"claim" needs --task <id>', 'The typed command is: task apply claim --schema 1 --task <id> --claimant <name>.', 'refused');
			}
			// The claimant travels INSIDE the command: the origin of an entry is not authenticated (MACH-280), so an enrolled machine can name
			// any claimant until that is fixed. First claim wins by the order of the log.
			if (input.args.claimant === undefined) {
				throw new ApplyError('"claim" needs --claimant <name>', 'The typed command is: task apply claim --schema 1 --task <id> --claimant <name>.', 'refused');
			}
			const found = await resolveForApply(ctx, input.args.task);
			// Same actor already holds it: the effect is there (a lease run out by now still means "this entry was applied").
			if (found.assignee === input.args.claimant) {
				return { op: 'claim', taskId: found.id, alreadyApplied: true, events: [] };
			}
			try {
				const claimed = await claimTask(ctx, {
					id: found.id,
					assignee: input.args.claimant,
					now: new Date(env.at),
					...(input.args.minutes === undefined ? {} : { leaseMinutes: input.args.minutes }),
				});
				return { op: 'claim', taskId: found.id, alreadyApplied: false, events: silent ? [] : claimed.events };
			} catch (error) {
				if (error instanceof TaskClaimedError) {
					throw new ApplyError(
						`task ${found.id} is already claimed by ${found.assignee ?? 'another worker'}`,
						'The first claim applied wins; this entry is refused on every node.',
						'refused'
					);
				}
				throw error;
			}
		}
		case 'result': {
			const { task, outcome, worker } = input.args;
			if (task === undefined || outcome === undefined || worker === undefined) {
				throw new ApplyError(
					'"result" needs --task <id>, --outcome <name> and --worker <name>',
					'The typed command is: task apply result --schema 1 --task <id> --outcome <completed|failed|cancelled|refused> --worker <name> --stdin.',
					'refused'
				);
			}
			if (!(RESULT_OUTCOMES as readonly string[]).includes(outcome)) {
				throw new ApplyError(`unknown outcome "${outcome}"`, `Use one of: ${RESULT_OUTCOMES.join(', ')}.`, 'refused');
			}
			const found = await resolveForApply(ctx, task);
			const text = describeResult(outcome, worker, resultBody(input.body));
			const author = `flow@${worker}`;
			// The same text from the same author is the same result: a replay (or a second delivery of the flow result) writes nothing.
			const full = await ctx.store.get(found.id);
			if ((full.comments ?? []).some(c => c.author === author && c.text === text)) {
				return { op: 'result', taskId: found.id, alreadyApplied: true, events: [] };
			}
			const added = await addComment(ctx, { id: found.id, text, author });
			return { op: 'result', taskId: found.id, alreadyApplied: false, events: silent ? [] : added.events };
		}
		default:
			throw new ApplyError(
				`unknown operation "${input.op}" (known: ${APPLY_OPERATIONS.join(', ')})`,
				'Update task on this node (task cli update) if the entry comes from a newer task.',
				'unsupported'
			);
	}
}

// An unknown task is the same answer on every node (the log order decides what exists): refused, never a failure that marks a node divergent.
async function resolveForApply(ctx: TaskServiceContext, ref: string) {
	try {
		return await ctx.store.resolve(ref);
	} catch (error) {
		if (error instanceof TaskNotFoundError) {
			throw new ApplyError(
				`task ${ref} does not exist on this node at this point of the log`,
				'A claim or a result applies after the entry that creates the task; this entry is refused on every node.',
				'refused'
			);
		}
		throw error;
	}
}
