// `task results`: read the flow results waiting in this machine's inbox and write each one on its task. A message is acknowledged only
// AFTER its task was saved, so a crash in between re-delivers it (the comment is then repeated: acceptable, never a lost result).
import type { TaskServiceContext } from '../context/context.js';
import type { TaskEvent } from '../events/events.js';
import { listStatuses } from '../projects/listStatuses.js';
import { addComment } from '../tasks/comments.js';
import { setStatus } from '../tasks/setStatus.js';
import { taskLabel } from '../tasks/taskKey.js';
import { decodeResult, TOPIC_RESULT, type FlowResult } from './flowDocuments.js';
import type { TaskWire, WireMessage } from './wire.js';

export interface ApplyOptions {
	/** A `completed` result also moves the task to the first positive terminal status of the project. Default: only the comment. */
	closeOnCompleted?: boolean;
}

export type ApplyOutcome =
	| { kind: 'applied'; messageId: string; task: string; status: FlowResult['status']; closed: boolean }
	/** Left in the inbox: it belongs to another project of this machine, or says nothing about a task. */
	| { kind: 'skipped'; messageId: string; reason: string }
	/** Left in the inbox: the message or the task could not be used. `hint` is the fix. */
	| { kind: 'failed'; messageId: string; error: string; hint?: string };

export interface ApplyResults {
	outcomes: ApplyOutcome[];
	events: TaskEvent[];
}

function describe(result: FlowResult): string {
	const run = result.executionId === undefined ? '' : ` (run ${result.executionId})`;
	return `Flow ${result.status} on ${result.by}${run}: ${result.comment}`;
}

async function applyOne(
	ctx: TaskServiceContext,
	wire: TaskWire,
	message: WireMessage,
	options: ApplyOptions,
	events: TaskEvent[]
): Promise<ApplyOutcome> {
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
	const comment = await addComment(ctx, { id: task.id, text: describe(result), author: `flow@${result.by}` });
	events.push(...comment.events);
	let closed = false;
	if (options.closeOnCompleted === true && result.status === 'completed') {
		const target = listStatuses(ctx).find(s => s.terminal && s.outcome === 'positive');
		if (target !== undefined && task.status !== target.name) {
			events.push(...(await setStatus(ctx, { id: task.id, status: target.name })).events);
			closed = true;
		}
	}
	// Only now, with the task saved, the network may forget the message.
	await wire.ack(message.id);
	return { kind: 'applied', messageId: message.id, task: taskLabel(ctx, task), status: result.status, closed };
}

export async function applyResults(ctx: TaskServiceContext, wire: TaskWire, options: ApplyOptions = {}): Promise<ApplyResults> {
	const messages = await wire.receive(TOPIC_RESULT);
	const outcomes: ApplyOutcome[] = [];
	const events: TaskEvent[] = [];
	// One after the other: a failing message never hides the next ones, and writes stay sequential.
	for (const message of messages) {
		try {
			outcomes.push(await applyOne(ctx, wire, message, options, events));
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
	return { outcomes, events };
}
