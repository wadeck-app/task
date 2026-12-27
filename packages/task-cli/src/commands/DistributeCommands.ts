// `task assign` and `task results`: hand a task to a worker as a flow request, and write the flow results back on their tasks.
// Parsing and output only: the documents, the rules and the transport are in task-service (distribute/).
import {
	applyResults,
	assignTask,
	createNodeCliExec,
	deliverEvents,
	selectWire,
	selectWorker,
	submitClaim,
	submitResult,
} from '@wadeck-app/task-service';

import type { ProjectCommand } from '../cli/env.js';
import { errorOutput, failure, jsonResult } from '../cli/output.js';

const ASSIGN_USAGE =
	'Usage: task assign <id> [--to <machine>] --flow <flow[@x.y.z]> --worker-project <worker project> [--param name=value]... [--requester <name>] [--json]\n' +
	'Sends the task as a flow request (flow\'s own format) to the worker through the configured transport (TASK_TRANSPORT, no default). Without --to, flow picks the worker (flow worker select). The claim for the worker goes through machine distribute first (first claim in the log wins on every node); a refused or pending claim sends nothing.\n' +
	'--param values may use {title}, {description}, {key}, {id}; without --param the params are title and description.';
const RESULTS_USAGE =
	'Usage: task results [--json]\n' +
	'Writes the flow results waiting in this machine\'s inbox as comments on their tasks, on EVERY node (the replicated command <@task> result of machine distribute), then acknowledges them. There is no --close: closing a task is not replicated.';

export const runAssign: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	let id: string | undefined;
	const option: Record<string, string | undefined> = {};
	const params: string[] = [];
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i]!;
		if (arg === '--to' || arg === '--flow' || arg === '--worker-project' || arg === '--requester' || arg === '--param') {
			const value = rest[i + 1];
			if (value === undefined || value.startsWith('--')) return errorOutput(jsonMode, `${arg} needs a value`, ASSIGN_USAGE);
			if (arg === '--param') params.push(value);
			else if (option[arg] !== undefined) return errorOutput(jsonMode, `${arg} given twice`, ASSIGN_USAGE);
			else option[arg] = value;
			i++;
		} else if (arg.startsWith('--')) {
			return errorOutput(jsonMode, `unknown flag: ${arg}`, ASSIGN_USAGE);
		} else if (id === undefined) {
			id = arg;
		} else {
			return errorOutput(jsonMode, `unexpected argument: ${arg}`, ASSIGN_USAGE);
		}
	}
	for (const [flag, name] of [['--flow', 'the flow to run'], ['--worker-project', 'the project on the worker']] as const) {
		if (option[flag] === undefined) return errorOutput(jsonMode, `${flag} is required: ${name}`, ASSIGN_USAGE);
	}
	if (id === undefined) return errorOutput(jsonMode, 'missing task id', ASSIGN_USAGE);
	try {
		const wire = selectWire(process.env['TASK_TRANSPORT'], {});
		const machineExec = createNodeCliExec('machine');
		const flowExec = createNodeCliExec('flow');
		const result = await assignTask(
			ctx,
			wire,
			{
				id,
				...(option['--to'] === undefined ? {} : { to: option['--to'] }),
				flow: option['--flow']!,
				project: option['--worker-project']!,
				params,
				requester: option['--requester'] ?? 'task',
				now: new Date(),
			},
			{
				select: (flow, project) => selectWorker(flowExec, flow, project),
				claim: claim => submitClaim(machineExec, claim),
			}
		);
		await deliverEvents(eventSink, result.events);
		if (jsonMode) return jsonResult({ worker: result.worker, request: result.request, delivery: result.receipt });
		const state = result.receipt.status === 'queued' ? 'queued by the network (delivered when the machine is reachable)' : 'delivered';
		return { exitCode: 0, output: `sent ${result.request.ref.key ?? result.request.requestId} to ${result.worker}: ${state}` };
	} catch (error) {
		return failure(jsonMode, error);
	}
};

export const runResults: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	for (const arg of rest) {
		return errorOutput(jsonMode, arg.startsWith('-') ? `unknown flag: ${arg}` : `unexpected argument: ${arg}`, RESULTS_USAGE);
	}
	try {
		const wire = selectWire(process.env['TASK_TRANSPORT'], {});
		const machineExec = createNodeCliExec('machine');
		const done = await applyResults(ctx, wire, { submit: input => submitResult(machineExec, input) });
		await deliverEvents(eventSink, done.events);
		const failed = done.outcomes.some(o => o.kind === 'failed');
		if (jsonMode) return { exitCode: failed ? 1 : 0, output: JSON.stringify({ outcomes: done.outcomes }, null, 2) };
		const lines = done.outcomes.map(o =>
			o.kind === 'applied'
				? `applied ${o.status} to ${o.task}${o.queued ? ' (queued in the log, applied everywhere when each node has run it)' : ''}`
				: o.kind === 'skipped'
					? `skipped ${o.messageId}: ${o.reason}`
					: `FAILED ${o.messageId}: ${o.error}${o.hint === undefined ? '' : `\n  fix: ${o.hint}`}`
		);
		return { exitCode: failed ? 1 : 0, output: lines.length === 0 ? 'no flow result waiting' : lines.join('\n') };
	} catch (error) {
		return failure(jsonMode, error);
	}
};
