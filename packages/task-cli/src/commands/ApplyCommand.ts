// `task apply <op>`: apply ONE replicated entry. Generic and transport-agnostic: whoever carries the entry (the distribute plugin's
// adapter reading machine's context, a test, a script) passes the entry as options. Parsing and output only; the rules are in
// task-service (distribute/apply).
import { applyCommand, ApplyError, APPLY_OPERATIONS, deliverEvents } from '@wadeck-app/task-service';

import type { ProjectCommand } from '../cli/env.js';
import { errorOutput, failure, jsonResult } from '../cli/output.js';

/** The largest body accepted on stdin, the same limit as a replicated command. */
const MAX_BODY_BYTES = 16 * 1024;

export const APPLY_USAGE =
	`Usage: task apply <${APPLY_OPERATIONS.join('|')}> --entry <id> --at <iso instant> --actor <name> --self <name> --schema <n> [--task <id> --claimant <name>] [--outcome <o> --worker <name>] [--minutes <n>] [--stdin] [--json]\n` +
	'Applies one replicated entry deterministically: the task id comes from --entry, the time from --at, the actor from --actor; events are raised only when --self equals --actor.\n' +
	'new reads {"title", "description"?} as JSON on stdin (--stdin); result needs --task, --outcome (completed|failed|cancelled|refused), --worker and {"comment", "executionId"?} on stdin; claim needs --task and --claimant (the name travels in the command: the origin of an entry is not authenticated). Exit codes: 0 applied or already applied, 1 failed, 3 refused (the entry loses or is wrong on every node), 4 unsupported (unknown schema or operation: update task). Run again with the same --entry: nothing is written twice.';

const VALUE_FLAGS = ['--entry', '--at', '--actor', '--self', '--schema', '--task', '--claimant', '--minutes', '--outcome', '--worker'] as const;

/** The instant of `--at`, read BEFORE the project is opened (the storage stamps its writes with it); undefined when the command is not `apply`. */
export function readApplyClock(args: string[]): string | undefined {
	const at = args[args.indexOf('--at') + 1];
	if (args.indexOf('--at') < 0 || at === undefined) return undefined;
	const instant = new Date(at);
	if (Number.isNaN(instant.getTime()) || instant.toISOString() !== at) {
		throw new ApplyError(`--at is not an ISO instant (like 2026-12-25T10:00:00.000Z): ${at}`, APPLY_USAGE);
	}
	return at;
}

async function readStdinJson(): Promise<unknown> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of process.stdin) {
		const buffer = chunk as Buffer;
		size += buffer.length;
		if (size > MAX_BODY_BYTES) throw new ApplyError('the body on stdin is over 16 KiB', 'Shorten the text; attachments are not replicated.');
		chunks.push(buffer);
	}
	try {
		return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
	} catch {
		throw new ApplyError('the body on stdin is not valid JSON', 'Send {"title": "...", "description": "..."}.');
	}
}

export const runApply: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	let op: string | undefined;
	let stdin = false;
	const option: Record<string, string | undefined> = {};
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i]!;
		if ((VALUE_FLAGS as readonly string[]).includes(arg)) {
			const value = rest[i + 1];
			if (value === undefined || value.startsWith('--')) return errorOutput(jsonMode, `${arg} needs a value`, APPLY_USAGE);
			if (option[arg] !== undefined) return errorOutput(jsonMode, `${arg} given twice`, APPLY_USAGE);
			option[arg] = value;
			i++;
		} else if (arg === '--stdin') {
			stdin = true;
		} else if (arg.startsWith('--')) {
			return errorOutput(jsonMode, `unknown flag: ${arg}`, APPLY_USAGE);
		} else if (op === undefined) {
			op = arg;
		} else {
			return errorOutput(jsonMode, `unexpected argument: ${arg}`, APPLY_USAGE);
		}
	}
	if (op === undefined) return errorOutput(jsonMode, 'missing operation', APPLY_USAGE);
	for (const flag of ['--entry', '--at', '--actor', '--self', '--schema'] as const) {
		if (option[flag] === undefined) return errorOutput(jsonMode, `${flag} is required`, APPLY_USAGE);
	}
	const schema = Number(option['--schema']);
	const minutes = option['--minutes'] === undefined ? undefined : Number(option['--minutes']);
	if (!Number.isInteger(schema) || (minutes !== undefined && !Number.isInteger(minutes))) {
		return errorOutput(jsonMode, '--schema and --minutes are whole numbers', APPLY_USAGE);
	}
	try {
		const body = stdin ? await readStdinJson() : undefined;
		const result = await applyCommand(
			ctx,
			{ entryId: option['--entry']!, at: option['--at']!, actor: option['--actor']!, self: option['--self']! },
			{
				op,
				schema,
				args: {
					...(option['--task'] === undefined ? {} : { task: option['--task'] }),
					...(option['--claimant'] === undefined ? {} : { claimant: option['--claimant'] }),
					...(option['--outcome'] === undefined ? {} : { outcome: option['--outcome'] }),
					...(option['--worker'] === undefined ? {} : { worker: option['--worker'] }),
					...(minutes === undefined ? {} : { minutes }),
				},
				...(body === undefined ? {} : { body }),
			}
		);
		await deliverEvents(eventSink, result.events);
		if (jsonMode) return jsonResult({ op: result.op, taskId: result.taskId, alreadyApplied: result.alreadyApplied });
		return { exitCode: 0, output: `${result.alreadyApplied ? 'already applied' : 'applied'} ${result.op} ${result.taskId}` };
	} catch (error) {
		const answer = failure(jsonMode, error);
		// Distinct codes for the carrier: refused and unsupported are not failures to retry.
		const code = error instanceof ApplyError ? (error.outcome === 'refused' ? 3 : error.outcome === 'unsupported' ? 4 : 1) : 1;
		return { ...answer, exitCode: code };
	}
};
