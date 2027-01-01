// Priority and assignee commands: set-priority, unset-priority, set-assignee, unset-assignee; the worker and holder of `next`.
// Parsing and output only: the rules (scale, lease, conflicts, events) live in task-service.
import { ConfigDir } from '@wadeck-app/shared-cli';
import {
	appendTaskLog,
	claimTask,
	clearTaskAssignee,
	clearTaskPriority,
	deliverEvents,
	getTaskLogDir,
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

import type { ProjectCommand } from '../../cli/parsing/env.js';
import { errorOutput, failure, jsonResult } from '../../cli/io/output.js';
import type { CommandResult } from '../../cli/io/output.js';

const SET_PRIORITY_USAGE = 'Usage: task set-priority <id> <priority>';
const UNSET_PRIORITY_USAGE = 'Usage: task unset-priority <id>';
const SET_ASSIGNEE_USAGE =
	'Usage: task set-assignee <id> <name...> [--lease <n>m|<n>h|<n>d] [--expected <name> | --expected-none] [--force] [--holder-pid <pid>|auto] [--holder-session <id>] [--json]\n' +
	'Words are joined with a space; put -- before a name that starts with --. Without --lease there is no expiry. Details: task set-assignee --help.';
const UNSET_ASSIGNEE_USAGE = 'Usage: task unset-assignee <id> [--expected <name>] [--force] [--json]';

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

interface AssigneeFlags {
	words: string[];
	expectations: Array<string | null>;
	values: Map<string, string>;
	force: boolean;
}

/** The flags of set-assignee and unset-assignee anywhere among the words; `allowed` names the ones the command knows. */
function parseAssigneeFlags(
	rest: string[],
	usage: string,
	allowed: ReadonlySet<string>,
	jsonMode: boolean
): AssigneeFlags | CommandResult {
	const flags: AssigneeFlags = { words: [], expectations: [], values: new Map(), force: false };
	let literal = false;
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i]!;
		if (literal || !arg.startsWith('--')) {
			flags.words.push(arg);
		} else if (arg === '--') {
			literal = true;
		} else if (!allowed.has(arg)) {
			return errorOutput(jsonMode, `unknown flag: ${arg}`, usage);
		} else if (arg === '--force') {
			flags.force = true;
		} else if (arg === '--expected-none') {
			flags.expectations.push(null);
		} else {
			const value = rest[++i];
			// A value starting with "-" is the next flag, not a value.
			if (value === undefined || value.startsWith('-')) {
				const problem = value === undefined ? 'requires a value' : `requires a value, found ${JSON.stringify(value)}`;
				return errorOutput(jsonMode, `${arg} ${problem}${arg === '--lease' ? `. ${LEASE_GRAMMAR}` : ''}`, usage);
			}
			if (arg === '--expected') flags.expectations.push(value);
			else if (flags.values.has(arg)) return errorOutput(jsonMode, `${arg} is given twice`, usage);
			else flags.values.set(arg, value);
		}
	}
	if (flags.expectations.length > 1) {
		return errorOutput(jsonMode, '--expected and --expected-none cannot be combined or repeated', usage);
	}
	return flags;
}

export const runSetAssignee: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	const flags = parseAssigneeFlags(
		rest,
		SET_ASSIGNEE_USAGE,
		new Set(['--', '--lease', '--expected', '--expected-none', '--force', '--holder-pid', '--holder-session']),
		jsonMode
	);
	if ('exitCode' in flags) return flags;
	const [id, ...words] = flags.words;
	if (!id || words.length === 0) {
		return errorOutput(jsonMode, 'missing arguments', SET_ASSIGNEE_USAGE);
	}
	const assignee = words.join(' ');
	const lease = flags.values.get('--lease');
	const expected = flags.expectations.length === 0 ? {} : { expected: flags.expectations[0]! };
	const force = flags.force ? { force: true } : {};
	const holderPid = flags.values.get('--holder-pid');
	const holderSession = flags.values.get('--holder-session');
	if (lease === undefined) {
		if (holderPid !== undefined || holderSession !== undefined) {
			return errorOutput(jsonMode, '--holder-pid and --holder-session go with --lease', SET_ASSIGNEE_USAGE);
		}
		return changeOutput(ctx, jsonMode, eventSink, () => setTaskAssignee(ctx, { id, assignee, ...expected, ...force }));
	}
	const leaseMinutes = parseLease(lease);
	if (typeof leaseMinutes === 'string') return errorOutput(jsonMode, leaseMinutes, SET_ASSIGNEE_USAGE);
	const holder = buildHolder(holderPid, holderSession);
	if (typeof holder === 'string') return errorOutput(jsonMode, holder, SET_ASSIGNEE_USAGE);
	let result: ClaimTaskResult;
	try {
		// The same name renews its lease.
		result = await claimTask(ctx, {
			id,
			claimedBy: assignee,
			leaseMinutes,
			holder,
			renew: true,
			...expected,
			...force,
		});
	} catch (error) {
		return failure(jsonMode, error);
	}
	await deliverEvents(eventSink, result.events);
	sayTakeover(result);
	const { task, outcome, previousAssignee, takeoverReason, warnings } = result;
	const { revision: _revision, ...record } = task;
	return jsonResult({
		...withTaskKey(ctx, withDescription(record)),
		outcome,
		...(previousAssignee === undefined ? {} : { previousAssignee }),
		...(takeoverReason === undefined ? {} : { takeoverReason }),
		...(warnings === undefined ? {} : { warnings }),
	});
};

export const runUnsetAssignee: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	const flags = parseAssigneeFlags(rest, UNSET_ASSIGNEE_USAGE, new Set(['--expected', '--force']), jsonMode);
	if ('exitCode' in flags) return flags;
	const [id, extra] = flags.words;
	if (!id) return errorOutput(jsonMode, 'missing arguments', UNSET_ASSIGNEE_USAGE);
	if (extra !== undefined) return errorOutput(jsonMode, `unexpected argument: ${extra}`, UNSET_ASSIGNEE_USAGE);
	const expected = flags.expectations[0];
	return changeOutput(ctx, jsonMode, eventSink, () =>
		clearTaskAssignee(ctx, {
			id,
			...(typeof expected === 'string' ? { expected } : {}),
			...(flags.force ? { force: true } : {}),
		})
	);
};

/** Said on stderr in both modes (the JSON answer carries them too): a takeover of a live lease must never be silent. */
function sayTakeover({ task, takeoverReason, warnings }: ClaimTaskResult): void {
	if (takeoverReason !== undefined) process.stderr.write(`Note: took ${task.id} over: ${takeoverReason}.\n`);
	for (const warning of warnings ?? []) process.stderr.write(`Warning: ${warning}\n`);
}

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

/** What `next` prints for a claimed task: the JSON answer, or one line with the lease. */
export function claimOutput(
	ctx: TaskServiceContext,
	jsonMode: boolean,
	result: ClaimTaskResult,
	claimedBy: string,
	now: Date
): CommandResult {
	const { task, outcome, previousAssignee, claimUntil, takeoverReason, warnings } = result;
	sayTakeover(result);
	if (jsonMode) {
		return jsonResult({
			taskId: task.id,
			...taskKeyOnly(ctx, task),
			outcome,
			assignee: task.assignee,
			claimUntil,
			...(task.holder === undefined ? {} : { holder: task.holder }),
			...(takeoverReason === undefined ? {} : { takeoverReason }),
			...(warnings === undefined ? {} : { warnings }),
			...(previousAssignee === undefined ? {} : { previousAssignee }),
			revision: task.revision,
			task: withDescription(task),
		});
	}
	const lease = formatDuration(Date.parse(claimUntil) - now.getTime());
	const who = task.assignee ?? claimedBy;
	const line =
		outcome === 'takeover'
			? `took over ${taskLabel(ctx, task)} from ${previousAssignee ?? 'nobody'} as ${who}`
			: `${outcome === 'renewed' ? 'renewed' : 'claimed'} ${taskLabel(ctx, task)} as ${who}`;
	return { exitCode: 0, output: `${line} until ${claimUntil} (${lease})` };
}

/** The worker name: `--as`, else TASK_WORKER; a blank one counts as unset (a blank name would claim as nobody). */
function workerName(asFlag: string | undefined): string | undefined {
	return [asFlag, process.env['TASK_WORKER']].map(value => value?.trim()).find(value => value);
}

/** What the caller acts as: the name, and the `--holder-session` that `task next` records. */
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
 * The worker of `next`, `list --actionable` and `list --available`: `--as`, else TASK_WORKER (both win, nothing is logged), else `session:<CLAUDE_CODE_SESSION_ID>`, which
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
