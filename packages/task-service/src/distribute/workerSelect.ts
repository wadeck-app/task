// Picks the machine that runs a flow request by asking flow (`flow worker select <flow> <project> --json`, flow-worker-directory.md).
// Task keeps no worker list and no rule of its own: flow owns the directory, the online state and the selection rule.
import type { MachineExec } from './machineWire.js';
import { WireError } from './wire.js';

export type WorkerChoice = { kind: 'worker'; worker: string; asleep: boolean } | { kind: 'pending'; reason: string };

// A flow id may carry a version (`id@x.y.z`).
const FLOW_WORD = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/;
const WORD = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function word(pattern: RegExp, value: string, what: string): string {
	if (!pattern.test(value)) {
		throw new WireError(
			`The ${what} "${value}" cannot go in a flow command.`,
			'Use letters, digits, ".", "_", ":", "-" ("@" in a flow id), 128 characters at most, starting with a letter or digit.'
		);
	}
	return value;
}

/** `exec` runs the `flow` binary (createNodeCliExec('flow')); injected so tests give a fake. */
export async function selectWorker(exec: MachineExec, flow: string, project: string, exclude: readonly string[] = []): Promise<WorkerChoice> {
	const args = [
		'worker',
		'select',
		word(FLOW_WORD, flow, 'flow'),
		word(WORD, project, 'worker project'),
		...exclude.flatMap(worker => ['--exclude', word(WORD, worker, 'excluded worker')]),
		'--json',
	];
	const result = await exec(args);
	const text = result.stderr.trim() || result.stdout.trim() || '(no output)';
	if (result.exitCode !== 0) {
		throw new WireError(
			`flow worker select failed (exit ${String(result.exitCode)}): ${text}`,
			'Check that flow is installed and its workers are registered (flow worker list --machines, flow distribute check), or name the machine yourself with --to.'
		);
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(result.stdout);
	} catch {
		parsed = undefined;
	}
	const answer = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Record<string, unknown>;
	if (answer['pending'] === true && typeof answer['reason'] === 'string') return { kind: 'pending', reason: answer['reason'] };
	if (typeof answer['worker'] === 'string' && answer['worker'] !== '' && typeof answer['asleep'] === 'boolean') {
		return { kind: 'worker', worker: answer['worker'], asleep: answer['asleep'] };
	}
	throw new WireError(
		`flow worker select answered something unexpected: ${text}`,
		'Update flow (flow cli update) and task (task cli update); the answer must be {"worker","asleep"} or {"pending","reason"}.'
	);
}
