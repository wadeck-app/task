// `task next`: claim the first available task in order. Parsing and output only: the selection, the ordering, the retry over lost
// races and the claim are task-service's nextTask.
import { deliverEvents, nextTask } from '@wadeck-app/task-service';

import type { ProjectCommand } from '../../cli/parsing/env.js';
import { errorOutput, failure, jsonResult } from '../../cli/io/output.js';
import type { CommandResult } from '../../cli/io/output.js';
import { closedStatusProblem, readSelectionFlag, repeatedProblem, valueProblem } from './ListFlags.js';
import type { SelectionFlags } from './ListFlags.js';
import { LEASE_GRAMMAR, NO_WORKER_MESSAGE, buildHolder, claimOutput, parseLease, resolveWorker } from './PriorityAssigneeCommands.js';

const NEXT_USAGE =
	'Usage: task next --as <name> [--status a,b] [--priority a,b] [--order <name>] [--lease <n>m|<n>h|<n>d] [--include-blocked] [--holder-pid <pid>|auto] [--holder-session <id>] [--fresh] [--json]\n' +
	'--as can be left out when the TASK_WORKER environment variable holds the name. Default statuses: every non-terminal status (a closed one in --status is refused); default order: priority-then-oldest; tasks with an open blockedBy link are skipped unless --include-blocked.';

export const runNext: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	const flags: SelectionFlags = { fresh: false };
	let as: string | undefined;
	let lease: string | undefined;
	let includeBlocked = false;
	let holderPid: string | undefined;
	let holderSession: string | undefined;
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i]!;
		if (arg === '--as' || arg === '--lease' || arg === '--holder-pid' || arg === '--holder-session') {
			const value = rest[i + 1];
			const problem = valueProblem(arg, value);
			if (problem !== undefined) {
				return errorOutput(jsonMode, arg === '--lease' ? `${problem}. ${LEASE_GRAMMAR}` : problem, NEXT_USAGE);
			}
			const seen = { '--as': as, '--lease': lease, '--holder-pid': holderPid, '--holder-session': holderSession }[arg];
			const repeated = repeatedProblem(arg, seen !== undefined);
			if (repeated !== undefined) return errorOutput(jsonMode, repeated, NEXT_USAGE);
			if (arg === '--as') as = value;
			else if (arg === '--lease') lease = value;
			else if (arg === '--holder-pid') holderPid = value;
			else holderSession = value;
			i++;
		} else if (arg === '--include-blocked') {
			includeBlocked = true;
		} else if (arg.startsWith('-')) {
			const read = readSelectionFlag(rest, i, flags);
			if (read === undefined) return errorOutput(jsonMode, `unknown flag: ${arg}`, NEXT_USAGE);
			if ('problem' in read) return errorOutput(jsonMode, read.problem, NEXT_USAGE);
			i += read.consumed;
		} else {
			return errorOutput(jsonMode, `unexpected argument: ${arg}`, NEXT_USAGE);
		}
	}
	const closed = closedStatusProblem(flags.statuses, ctx.config, 'task next');
	if (closed !== undefined) return errorOutput(jsonMode, closed.problem, closed.hint);
	const worker = resolveWorker(as, holderSession);
	if (worker === undefined) return errorOutput(jsonMode, NO_WORKER_MESSAGE, NEXT_USAGE);
	const claimedBy = worker.name;
	let leaseMinutes: number | undefined;
	if (lease !== undefined) {
		const parsed = parseLease(lease);
		if (typeof parsed === 'string') return errorOutput(jsonMode, parsed, NEXT_USAGE);
		leaseMinutes = parsed;
	}
	const holder = buildHolder(holderPid, worker.holderSession);
	if (typeof holder === 'string') return errorOutput(jsonMode, holder, NEXT_USAGE);
	const now = new Date();
	let result: Awaited<ReturnType<typeof nextTask>>;
	try {
		result = await nextTask(ctx, {
			claimedBy,
			holder,
			now,
			...(flags.statuses === undefined ? {} : { statuses: flags.statuses }),
			...(flags.priorities === undefined ? {} : { priorities: flags.priorities }),
			...(flags.order === undefined ? {} : { order: flags.order }),
			...(leaseMinutes === undefined ? {} : { leaseMinutes }),
			...(flags.fresh ? { fresh: true } : {}),
			...(includeBlocked ? { includeBlocked: true } : {}),
		});
	} catch (error) {
		return failure(jsonMode, error);
	}
	if (result.claim === undefined) return describeNoTask(result.lost, result.skippedBlocked, jsonMode, result.skippedNotBefore);
	await deliverEvents(eventSink, result.claim.events);
	const printed = claimOutput(ctx, jsonMode, result.claim, claimedBy, now);
	return jsonMode
		? jsonResult({
				...(JSON.parse(printed.output) as object),
				skippedBlocked: result.skippedBlocked,
				...(result.skippedNotBefore === undefined ? {} : { skippedNotBefore: result.skippedNotBefore }),
			})
		: printed;
};

/**
 * Nothing was claimed. That is an answer, not a failure (a dispatcher polls this command), but a lost race must not read as an empty
 * queue: `lost` says how many candidates other workers took meanwhile.
 */
export function describeNoTask(
	lost: number,
	skippedBlocked: number,
	jsonMode: boolean,
	skippedNotBefore?: number
): CommandResult {
	if (jsonMode) {
		return jsonResult({ task: null, lost, skippedBlocked, ...(skippedNotBefore === undefined ? {} : { skippedNotBefore }) });
	}
	const dated = skippedNotBefore === undefined ? '' : ` (${skippedNotBefore} task(s) not workable before their not-before date, see task list --open)`;
	return {
		exitCode: 0,
		output:
			lost === 0
				? `no available task${dated}`
				: `no available task: ${lost} candidate(s) were claimed by other workers meanwhile, retry`,
	};
}
