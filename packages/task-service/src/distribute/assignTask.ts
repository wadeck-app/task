// `task assign`: encode a task as a flow request (flow's format) and hand it to the transport. The task keeps no worker concept: the
// coordinator only records, in a comment, that the request left (and whether the network keeps it for later).
import type { TaskServiceContext } from '../context/context.js';
import type { TaskEvent } from '../events/events.js';
import { addComment } from '../tasks/comments.js';
import { taskLabel } from '../tasks/taskKey.js';
import { encodeRequest, InvalidRequestError, TOPIC_REQUEST, type FlowRequest } from './flowDocuments.js';
import type { SubmitOutcome } from './distributeSubmit.js';
import { WireError, type SendReceipt, type TaskWire } from './wire.js';
import type { WorkerChoice } from './workerSelect.js';

export interface AssignInput {
	/** Task id, prefix or KEY-n. */
	id: string;
	/** The worker machine, as `machine` names it. Absent: flow picks it (`flow worker select`). */
	to?: string;
	/** The flow to run, `id` or `id@x.y.z`: the requester picks it. */
	flow: string;
	/** The project ON THE WORKER where the flow is looked up. */
	project: string;
	/** `name=value` pairs; values may use `{title}`, `{description}`, `{key}`, `{id}`. Absent = `title` and `description`. */
	params?: readonly string[];
	/** Recorded in the run origin (1 to 80 characters). */
	requester: string;
	/** The instant of the request (injected by the caller: a replay must give the same document). */
	now: Date;
}

export interface AssignResult {
	/** The machine the request went to (named by --to or chosen by flow). */
	worker: string;
	request: FlowRequest;
	receipt: SendReceipt;
	events: TaskEvent[];
}

function buildParams(specs: readonly string[] | undefined, fields: Record<string, string>): Record<string, string> {
	if (specs === undefined || specs.length === 0) {
		return { title: fields['title']!, ...(fields['description'] === '' ? {} : { description: fields['description']! }) };
	}
	const params: Record<string, string> = {};
	for (const spec of specs) {
		const at = spec.indexOf('=');
		if (at < 1) {
			throw new InvalidRequestError(
				`--param "${spec}" is not name=value.`,
				'Write it as --param name=value (values may use {title}, {description}, {key}, {id}).'
			);
		}
		params[spec.slice(0, at)] = spec
			.slice(at + 1)
			.replace(/\{(title|description|key|id)\}/g, (_match, name: string) => fields[name] ?? '');
	}
	return params;
}

/** What assign needs from the network besides the wire: flow's choice of a worker and the replicated claim. */
export interface AssignDeps {
	select: (flow: string, project: string) => Promise<WorkerChoice>;
	claim: (input: { project: string; task: string; claimant: string }) => Promise<SubmitOutcome>;
}

export async function assignTask(ctx: TaskServiceContext, wire: TaskWire, input: AssignInput, deps: AssignDeps): Promise<AssignResult> {
	const task = await ctx.store.resolve(input.id);
	const key = taskLabel(ctx, task);
	let worker = input.to;
	if (worker === undefined) {
		const choice = await deps.select(input.flow, input.project);
		if (choice.kind === 'pending') {
			throw new WireError(
				`No worker can take ${key} yet: ${choice.reason}`,
				'Register a worker for this flow (flow worker list --machines), or name the machine yourself with --to. Nothing was claimed or sent.'
			);
		}
		worker = choice.worker;
	}
	// The claim goes first, through the ordered log: the first claim wins on every node, so a refused one means nothing is sent.
	const claim = await deps.claim({ project: ctx.project.name, task: task.id, claimant: worker });
	if (claim.refused !== undefined) {
		throw new WireError(
			`${key} was not handed to ${worker}: ${claim.refused}`,
			'Another claim is ahead in the log; read the task (task show) before assigning it again. Nothing was sent.'
		);
	}
	if (claim.state !== 'done') {
		throw new WireError(
			`The claim of ${key} for ${worker} is still pending (command ${claim.id}); nothing was sent.`,
			`Check it with: machine distribute result ${claim.id}, then run task assign again (a claim already applied is accepted).`
		);
	}
	const fields = { title: task.title, description: task.description ?? '', key, id: task.id };
	const request: FlowRequest = {
		v: 1,
		kind: 'flow-request',
		// The task id is the request id: assigning the same task twice is the same request (flow starts one run, the carrier dedups the key).
		requestId: task.id,
		flow: input.flow,
		project: input.project,
		params: buildParams(input.params, fields),
		requester: input.requester,
		ref: { kind: 'task', id: task.id, key, ...(ctx.project.id === undefined ? {} : { project: ctx.project.id }) },
		createdAt: input.now.toISOString(),
	};
	const payload = encodeRequest(request);
	const receipt = await wire.send(worker, TOPIC_REQUEST, payload, task.id);
	const where =
		receipt.status === 'queued' ? 'queued by the network, it will be delivered when the machine is reachable' : 'delivered';
	const comment = await addComment(ctx, {
		id: task.id,
		text: `Sent to ${worker}: flow ${input.flow} (project ${input.project}); ${receipt.duplicate ? 'already known there; ' : ''}${where}.`,
		author: 'task',
	});
	return { worker, request, receipt, events: comment.events };
}
