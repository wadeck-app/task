// Priority, assignee and claim commands: set-priority, unset-priority, set-assignee, unset-assignee, claim, release.
// Parsing and output only: the rules (scale, lease, conflicts, events) live in task-service.
import { ConfigDir } from '@wadeck-app/shared-cli';
import {
	appendTaskLog,
	claimTask,
	clearTaskAssignee,
	clearTaskPriority,
	deliverEvents,
	getTaskLogDir,
	releaseTask,
	setTaskAssignee,
	setTaskPriority,
	taskKeyOnly,
	taskLabel,
	withTaskKey,
	withDescription,
} from '@wadeck-app/task-service';
import type { ClaimTaskResult, EventSink, TaskChangeResult, TaskServiceContext } from '@wadeck-app/task-service';
import {
	HOLDER_PID_MAX,
	MAX_LEASE_MINUTES,
	findAgentSessionPid,
	formatDuration,
	localHolderMachine,
	processStartToken,
} from '@wadeck-app/task-core';
import type { ClaimHolder } from '@wadeck-app/task-core';

import type { ProjectCommand } from '../cli/env.js';
import { errorOutput, failure, jsonResult } from '../cli/output.js';
import type { CommandResult } from '../cli/output.js';

const SET_PRIORITY_USAGE = 'Usage: task set-priority <id> <priority>';
const UNSET_PRIORITY_USAGE = 'Usage: task unset-priority <id>';
const SET_ASSIGNEE_USAGE =
	'Usage: task set-assignee <id> <name...> [--expected <name> | --expected-none]\n' +
	'Words are joined with a space; put -- before a name that starts with --. Sets the person responsible, not the claim. --expected: only when that name is responsible (--expected-none: nobody).';
const UNSET_ASSIGNEE_USAGE = 'Usage: task unset-assignee <id>';
const CLAIM_USAGE =
	'Usage: task claim <id> --as <name> [--lease <n>m|<n>h|<n>d] [--renew] [--force] [--holder-pid <pid>|auto] [--holder-session <id>] [--json]\n' +
	'--as can be left out when the TASK_WORKER environment variable holds the name. The lease is a whole number with a unit: 30m, 2h, 1d.';
const RELEASE_USAGE = 'Usage: task release <id> [--as <name>] [--force] [--json]';

/** The non-empty arguments of a command that takes exactly the given positionals and no flag. */
function exactArgs(rest: string[], count: number, usage: string, jsonMode: boolean): string[] | CommandResult {
	const flag = rest.find(arg => arg.startsWith('--'));
	if (flag !== undefined) return errorOutput(jsonMode, `unknown flag: ${flag}`, usage);
	if (rest.length < count) return errorOutput(jsonMode, 'missing arguments', usage);
	if (rest.length > count) return errorOutput(jsonMode, `unexpected argument: ${rest[count]}`, usage);
	return rest;
}

export const runSetPriority: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	const args = exactArgs(rest, 2, SET_PRIORITY_USAGE, jsonMode);
	if (!Array.isArray(args)) return args as CommandResult;
	return changeOutput(ctx, jsonMode, eventSink, () => setTaskPriority(ctx, { id: args[0]!, priority: args[1]! }));
};

export const runUnsetPriority: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	const args = exactArgs(rest, 1, UNSET_PRIORITY_USAGE, jsonMode);
	if (!Array.isArray(args)) return args as CommandResult;
	return changeOutput(ctx, jsonMode, eventSink, () => clearTaskPriority(ctx, { id: args[0]! }));
};

export const runSetAssignee: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	const words: string[] = [];
	let literal = false;
	const expectations: Array<string | null> = [];
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i]!;
		if (!literal && arg === '--') {
			literal = true;
		} else if (!literal && arg === '--expected-none') {
			expectations.push(null);
		} else if (!literal && arg === '--expected') {
			const name = rest[++i];
			if (name === undefined || name.startsWith('--')) {
				return errorOutput(jsonMode, '--expected requires a name', SET_ASSIGNEE_USAGE);
			}
			expectations.push(name);
		} else if (!literal && arg.startsWith('--')) {
			return errorOutput(jsonMode, `unknown flag: ${arg}`, SET_ASSIGNEE_USAGE);
		} else {
			words.push(arg);
		}
	}
	const [id, ...name] = words;
	if (!id || name.length === 0) {
		return errorOutput(jsonMode, 'missing arguments', SET_ASSIGNEE_USAGE);
	}
	if (expectations.length > 1) {
		return errorOutput(jsonMode, '--expected and --expected-none cannot be combined or repeated', SET_ASSIGNEE_USAGE);
	}
	const expected = expectations.length === 0 ? {} : { expected: expectations[0]! };
	return changeOutput(ctx, jsonMode, eventSink, () =>
		setTaskAssignee(ctx, { id, assignee: name.join(' '), ...expected })
	);
};

export const runUnsetAssignee: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	const args = exactArgs(rest, 1, UNSET_ASSIGNEE_USAGE, jsonMode);
	if (!Array.isArray(args)) return args as CommandResult;
	return changeOutput(ctx, jsonMode, eventSink, () => clearTaskAssignee(ctx, { id: args[0]! }));
};

/** Runs a use case that returns `{task, events}`, delivers the events once the change is saved, prints the task. */
async function changeOutput(
	ctx: TaskServiceContext,
	jsonMode: boolean,
	eventSink: EventSink,
	useCase: () => Promise<TaskChangeResult>
): Promise<CommandResult> {
	let result: TaskChangeResult;
	try {
		result = await useCase();
	} catch (error) {
		return failure(jsonMode, error);
	}
	await deliverEvents(eventSink, result.events);
	return jsonResult(withTaskKey(ctx, withDescription(result.task)));
}

export const LEASE_GRAMMAR =
	'A lease is a whole number and a unit: <n>m minutes, <n>h hours or <n>d days (for example 30m, 2h, 1d).';
const LEASE_UNIT_MINUTES: Record<string, number> = { m: 1, h: 60, d: 1440 };

/** `30m`, `2h`, `1d` to minutes. Anything else (seconds, decimals, a bare number, a sign, blanks) is an error naming the grammar. */
export function parseLease(text: string): number | string {
	const match = /^(\d+)([mhd])$/.exec(text);
	if (match === null) {
		return `--lease ${JSON.stringify(text)} is not a duration. ${LEASE_GRAMMAR}`;
	}
	const minutes = Number(match[1]) * LEASE_UNIT_MINUTES[match[2]!]!;
	if (minutes < 1 || minutes > MAX_LEASE_MINUTES) {
		return `--lease ${text} is out of range: a lease is 1 minute to ${MAX_LEASE_MINUTES / 1440} days. ${LEASE_GRAMMAR}`;
	}
	return minutes;
}

interface ClaimFlags {
	positionals: string[];
	as: string | undefined;
	lease: string | undefined;
	holderPid: string | undefined;
	holderSession: string | undefined;
	renew: boolean;
	force: boolean;
}

/**
 * The holder of a claim made by this command: always this host (and its machine id when the OS gives one); the pid only when the caller
 * names the process (this command exits right after the claim, so its own pid would say "gone" at once); the start token of that pid
 * when the OS can read it. `--holder-pid auto` is the nearest ancestor process named `claude` (the agent session that runs this command).
 * A bad pid, or an `auto` that finds no session, is an error text, never a default.
 */
export function buildHolder(
	holderPid: string | undefined,
	holderSession: string | undefined,
	resolveAuto: () => number | string = findAgentSessionPid
): ClaimHolder | string {
	const machine = localHolderMachine();
	let pid: number | undefined;
	if (holderPid === 'auto') {
		const found = resolveAuto();
		if (typeof found === 'string') return found;
		pid = found;
	} else if (holderPid !== undefined) {
		if (!/^[1-9]\d*$/.test(holderPid) || Number(holderPid) > HOLDER_PID_MAX) {
			return `--holder-pid ${JSON.stringify(holderPid)} is not a process id: give a whole number from 1 to ${HOLDER_PID_MAX}, or auto for the agent session that runs this command.`;
		}
		pid = Number(holderPid);
	}
	const procStart = pid === undefined ? undefined : processStartToken(pid);
	return {
		...machine,
		...(pid === undefined ? {} : { pid }),
		...(procStart === undefined ? {} : { procStart }),
		...(holderSession === undefined ? {} : { sessionId: holderSession }),
	};
}

/** Flags of claim and release (`allowed` names the ones the command knows) anywhere among the positionals. */
function parseClaimFlags(
	rest: string[],
	usage: string,
	allowed: ReadonlySet<string>,
	jsonMode: boolean
): ClaimFlags | CommandResult {
	const flags: ClaimFlags = {
		positionals: [],
		as: undefined,
		lease: undefined,
		holderPid: undefined,
		holderSession: undefined,
		renew: false,
		force: false,
	};
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i]!;
		if (!arg.startsWith('--')) {
			flags.positionals.push(arg);
		} else if (!allowed.has(arg)) {
			return errorOutput(jsonMode, `unknown flag: ${arg}`, usage);
		} else if (arg === '--as' || arg === '--lease' || arg === '--holder-pid' || arg === '--holder-session') {
			const value = rest[++i];
			// A value starting with "-" is the next flag, not a value (`--as --renew` would claim as "--renew").
			if (value === undefined || value.startsWith('-')) {
				return errorOutput(
					jsonMode,
					value === undefined
						? `${arg} requires a value`
						: `${arg} requires a value, found ${JSON.stringify(value)} (a value cannot start with "-").${arg === '--lease' ? ` ${LEASE_GRAMMAR}` : ''}`,
					usage
				);
			}
			if (arg === '--as') flags.as = value;
			else if (arg === '--lease') flags.lease = value;
			else if (arg === '--holder-pid') flags.holderPid = value;
			else flags.holderSession = value;
		} else if (arg === '--renew') {
			flags.renew = true;
		} else {
			flags.force = true;
		}
	}
	return flags;
}

export const runClaim: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	const flags = parseClaimFlags(
		rest,
		CLAIM_USAGE,
		new Set(['--as', '--lease', '--renew', '--force', '--holder-pid', '--holder-session']),
		jsonMode
	);
	if ('exitCode' in flags) return flags;
	const [id, extra] = flags.positionals;
	if (!id) return errorOutput(jsonMode, 'missing id', CLAIM_USAGE);
	if (extra !== undefined) return errorOutput(jsonMode, `unexpected argument: ${extra}`, CLAIM_USAGE);
	// A blank --as or TASK_WORKER counts as unset: a blank name would claim as nobody.
	const worker = resolveWorker(flags.as, flags.holderSession);
	if (worker === undefined) return errorOutput(jsonMode, NO_WORKER_MESSAGE, CLAIM_USAGE);
	const claimedBy = worker.name;
	let leaseMinutes: number | undefined;
	if (flags.lease !== undefined) {
		const parsed = parseLease(flags.lease);
		if (typeof parsed === 'string') return errorOutput(jsonMode, parsed, CLAIM_USAGE);
		leaseMinutes = parsed;
	}
	const holder = buildHolder(flags.holderPid, worker.holderSession);
	if (typeof holder === 'string') return errorOutput(jsonMode, holder, CLAIM_USAGE);
	const now = new Date();
	let result: Awaited<ReturnType<typeof claimTask>>;
	try {
		result = await claimTask(ctx, {
			id,
			claimedBy,
			holder,
			now,
			...(leaseMinutes === undefined ? {} : { leaseMinutes }),
			...(flags.renew ? { renew: true } : {}),
			...(flags.force ? { force: true } : {}),
		});
	} catch (error) {
		return failure(jsonMode, error);
	}
	await deliverEvents(eventSink, result.events);
	return claimOutput(ctx, jsonMode, result, claimedBy, now);
};

/** What `claim` and `next` print for a claimed task: the JSON answer, or one line with the lease. */
export function claimOutput(
	ctx: TaskServiceContext,
	jsonMode: boolean,
	result: ClaimTaskResult,
	claimedBy: string,
	now: Date
): CommandResult {
	const { task, outcome, previousClaimedBy, leaseUntil, takeoverReason, warnings } = result;
	// Said on stderr in both modes (the JSON answer carries them too): a takeover of a live lease must never be silent.
	if (takeoverReason !== undefined) process.stderr.write(`Note: took ${task.id} over: ${takeoverReason}.\n`);
	for (const warning of warnings ?? []) process.stderr.write(`Warning: ${warning}\n`);
	if (jsonMode) {
		return jsonResult({
			taskId: task.id,
			...taskKeyOnly(ctx, task),
			outcome,
			claimedBy: task.claimedBy,
			claimedAt: task.claimedAt,
			leaseUntil,
			...(task.holder === undefined ? {} : { holder: task.holder }),
			...(takeoverReason === undefined ? {} : { takeoverReason }),
			...(warnings === undefined ? {} : { warnings }),
			...(previousClaimedBy === undefined ? {} : { previousClaimedBy }),
			revision: task.revision,
			task: withDescription(task),
		});
	}
	const lease = formatDuration(Date.parse(leaseUntil) - now.getTime());
	const who = task.claimedBy ?? claimedBy;
	const line =
		outcome === 'takeover'
			? `took over ${taskLabel(ctx, task)} from ${previousClaimedBy ?? 'nobody'} as ${who}`
			: `${outcome === 'renewed' ? 'renewed' : 'claimed'} ${taskLabel(ctx, task)} as ${who}`;
	return { exitCode: 0, output: `${line} until ${leaseUntil} (${lease})` };
}

/** The worker name: `--as`, else TASK_WORKER; a blank one counts as unset (a blank name would claim as nobody). */
export function workerName(asFlag: string | undefined): string | undefined {
	return [asFlag, process.env['TASK_WORKER']].map(value => value?.trim()).find(value => value);
}

/** What `task claim` and `task next` act as: the name and the `--holder-session` to record. */
export interface ResolvedWorker {
	name: string;
	holderSession: string | undefined;
}

/** Records, in the task log only, that the worker name was guessed: nothing on stdout or stderr (the agent context stays empty). */
function logGuessedWorker(name: string, source: string): void {
	appendTaskLog(
		getTaskLogDir(ConfigDir.get('task')),
		'info',
		`worker name guessed: "${name}" from ${source} (neither --as nor TASK_WORKER was given)`
	);
}

/**
 * The worker of a claim: `--as`, else TASK_WORKER (both win, nothing is logged), else `session:<CLAUDE_CODE_SESSION_ID>`, which
 * also becomes the `--holder-session` when none was given. One line in the task log says the name was guessed. Undefined when
 * there is nothing to go on: the caller reports the error.
 */
export function resolveWorker(
	asFlag: string | undefined,
	holderSession: string | undefined,
	logGuess: (name: string, source: string) => void = logGuessedWorker
): ResolvedWorker | undefined {
	const named = workerName(asFlag);
	if (named !== undefined) return { name: named, holderSession };
	const sessionId = process.env['CLAUDE_CODE_SESSION_ID']?.trim();
	if (sessionId === undefined || sessionId === '') return undefined;
	const name = `session:${sessionId}`;
	logGuess(name, 'the CLAUDE_CODE_SESSION_ID environment variable');
	return { name, holderSession: holderSession ?? sessionId };
}

export const NO_WORKER_MESSAGE =
	'who is claiming? --as <name> is required when neither the TASK_WORKER nor the CLAUDE_CODE_SESSION_ID environment variable is set';

export const runRelease: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	const flags = parseClaimFlags(rest, RELEASE_USAGE, new Set(['--as', '--force']), jsonMode);
	if ('exitCode' in flags) return flags;
	const [id, extra] = flags.positionals;
	if (!id) return errorOutput(jsonMode, 'missing id', RELEASE_USAGE);
	if (extra !== undefined) return errorOutput(jsonMode, `unexpected argument: ${extra}`, RELEASE_USAGE);
	let result: Awaited<ReturnType<typeof releaseTask>>;
	try {
		result = await releaseTask(ctx, {
			id,
			...(flags.as === undefined ? {} : { claimedBy: flags.as }),
			...(flags.force ? { force: true } : {}),
		});
	} catch (error) {
		return failure(jsonMode, error);
	}
	await deliverEvents(eventSink, result.events);
	return jsonMode
		? jsonResult({
				taskId: result.task.id,
				...taskKeyOnly(ctx, result.task),
				previousClaimedBy: result.previousClaimedBy,
				task: withTaskKey(ctx, withDescription(result.task)),
			})
		: { exitCode: 0, output: `released ${taskLabel(ctx, result.task)} (was held by ${result.previousClaimedBy})` };
};
