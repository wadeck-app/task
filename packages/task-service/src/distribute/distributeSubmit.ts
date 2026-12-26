// Submits ONE replicated task command through `machine distribute` (the ordered log, applied on every node by the alias <@task>, see
// machine/distributeInfo.ts and apply/applyCommand.ts). Every word of the command is validated here; a body travels on stdin only.
import type { MachineExec } from './machineWire.js';
import { WireError } from './wire.js';

export interface SubmitOutcome {
	/** The command id of machine (`machine distribute result <id>`). */
	id: string;
	/** `done` = applied by every node that has run it; a tool that refused is still `done` with a `refused` reason. */
	state: 'done' | 'pending';
	index?: number;
	/** The tool's verdict when it refused the entry (same verdict on every node), e.g. "task x is already claimed by alice". */
	refused?: string;
}

const WORD = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function word(value: string, what: string): string {
	if (!WORD.test(value)) {
		throw new WireError(
			`The ${what} "${value}" cannot go in a replicated command.`,
			'Use letters, digits, ".", "_", ":" and "-" (128 characters at most, starting with a letter or digit).'
		);
	}
	return value;
}

/** Runs `machine distribute [--stdin] --json -- <@task> <words...>`. */
export async function submitTaskCommand(exec: MachineExec, words: readonly string[], body?: string): Promise<SubmitOutcome> {
	const args = ['distribute', '--json', ...(body === undefined ? [] : ['--stdin']), '--', '<@task>', ...words];
	const result = await exec(args, body);
	const text = result.stderr.trim() || result.stdout.trim() || '(no output)';
	if (result.exitCode !== 0) {
		throw new WireError(
			`machine distribute failed (exit ${String(result.exitCode)}): ${text}`,
			'Check that the machine daemon runs (machine status) and that the alias <@task> and the allow set are signed here (task distribute check).'
		);
	}
	let doc: Record<string, unknown> = {};
	try {
		const parsed: unknown = JSON.parse(result.stdout);
		if (typeof parsed === 'object' && parsed !== null) doc = parsed as Record<string, unknown>;
	} catch {
		// reported below
	}
	const state = doc['state'];
	if (typeof doc['id'] !== 'string' || (state !== 'done' && state !== 'pending')) {
		throw new WireError(`machine distribute answered something unexpected: ${text}`, 'Update machine (machine cli update) and task (task cli update).');
	}
	const reason = doc['reason'];
	return {
		id: doc['id'],
		state,
		...(typeof doc['index'] === 'number' ? { index: doc['index'] } : {}),
		...(state === 'done' && typeof reason === 'string' && reason !== '' ? { refused: reason } : {}),
	};
}

/** `<@task> claim -p <project> --schema 1 --task <id> --claimant <name>`: the first claim in the log wins on every node. */
export async function submitClaim(exec: MachineExec, input: { project: string; task: string; claimant: string }): Promise<SubmitOutcome> {
	return submitTaskCommand(exec, [
		'claim',
		'-p',
		word(input.project, 'project name'),
		'--schema',
		'1',
		'--task',
		word(input.task, 'task id'),
		'--claimant',
		word(input.claimant, 'claimant'),
	]);
}

/** `<@task> result -p <project> --schema 1 --task <id> --outcome <o> --worker <name> --stdin`: the flow result is written on the task on EVERY node. */
export async function submitResult(
	exec: MachineExec,
	input: { project: string; task: string; outcome: string; worker: string; comment: string; executionId?: string }
): Promise<SubmitOutcome> {
	return submitTaskCommand(
		exec,
		[
			'result',
			'-p',
			word(input.project, 'project name'),
			'--schema',
			'1',
			'--task',
			word(input.task, 'task id'),
			'--outcome',
			word(input.outcome, 'outcome'),
			'--worker',
			word(input.worker, 'worker'),
			'--stdin',
		],
		JSON.stringify({ comment: input.comment, ...(input.executionId === undefined ? {} : { executionId: input.executionId }) })
	);
}
