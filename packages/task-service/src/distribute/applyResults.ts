// `task results`: read the flow results waiting in this machine's inbox and write each one on its task on EVERY node, as the replicated
// command `<@task> result` of `machine distribute` (the coordinator is the proposer). A message is acknowledged only AFTER the network
// accepted the command, so a crash in between re-delivers it (the same result is then already applied: nothing is written twice).
import type { TaskServiceContext } from '../context/context.js';
import type { TaskEvent } from '../events/events.js';
import { taskLabel } from '../tasks/taskKey.js';
import type { SubmitOutcome } from './distributeSubmit.js';
import { decodeResult, TOPIC_RESULT, type FlowResult } from './flowDocuments.js';
import type { TaskWire, WireMessage } from './wire.js';

export type ApplyOutcome =
	| { kind: 'applied'; messageId: string; task: string; status: FlowResult['status']; queued: boolean }
	/** Left in the inbox: it belongs to another project of this machine, or says nothing about a task. */
	| { kind: 'skipped'; messageId: string; reason: string }
	/** Left in the inbox: the message or the task could not be used. `hint` is the fix. */
	| { kind: 'failed'; messageId: string; error: string; hint?: string };

export interface ApplyResults {
	outcomes: ApplyOutcome[];
	events: TaskEvent[];
}

/** What applyResults needs from the network: the replicated write of one result. */
export interface ResultDeps {
	submit: (input: { project: string; task: string; outcome: string; worker: string; comment: string; executionId?: string }) => Promise<SubmitOutcome>;
}

async function applyOne(ctx: TaskServiceContext, wire: TaskWire, message: WireMessage, deps: ResultDeps): Promise<ApplyOutcome> {
	const result = decodeResult(message.payload);
	const ref = result.ref;
	if (ref?.['kind'] !== 'task' || typeof ref['id'] !== 'string') {
		return { kind: 'skipped', messageId: message.id, reason: `result ${result.requestId} has no task in its ref (not sent by task)` };
	}
	const project = ref['project'];
	if (typeof project === 'string' && ctx.project.id !== undefined && project !== ctx.project.id) {
		return {
			kind: 'skipped',
			messageId: message.id,
			reason: `result ${result.requestId} belongs to project ${project}, not ${ctx.project.id}: run task results -p ${project}`,
		};
	}
	const task = await ctx.store.resolve(ref['id']);
	const sent = await deps.submit({
		project: ctx.project.name,
		task: task.id,
		outcome: result.status,
		worker: result.by,
		comment: result.comment,
		...(result.executionId === undefined ? {} : { executionId: result.executionId }),
	});
	if (sent.refused !== undefined) {
		return {
			kind: 'failed',
			messageId: message.id,
			error: `the result for ${taskLabel(ctx, task)} was refused by the tool: ${sent.refused}`,
			hint: 'Read the entry with machine distribute result; the message stays in the inbox.',
		};
	}
	// Only now, with the command accepted by the network (done, or queued in the log), the message may be forgotten.
	await wire.ack(message.id);
	return { kind: 'applied', messageId: message.id, task: taskLabel(ctx, task), status: result.status, queued: sent.state !== 'done' };
}

export async function applyResults(ctx: TaskServiceContext, wire: TaskWire, deps: ResultDeps): Promise<ApplyResults> {
	const messages = await wire.receive(TOPIC_RESULT);
	const outcomes: ApplyOutcome[] = [];
	// One after the other: a failing message never hides the next ones, and submissions stay sequential (the log orders them).
	for (const message of messages) {
		try {
			outcomes.push(await applyOne(ctx, wire, message, deps));
		} catch (error) {
			const hint = (error as { hint?: unknown }).hint;
			outcomes.push({
				kind: 'failed',
				messageId: message.id,
				error: error instanceof Error ? error.message : String(error),
				...(typeof hint === 'string' ? { hint } : {}),
			});
		}
	}
	// The comments are written by the apply on each node (events only on the node that proposed it, raised there by the applier).
	return { outcomes, events: [] };
}
