// The machine adapter of the distribute plugin: maps the context `machine distribute` gives an applier (the `MACHINE_LOG_*` variables)
// onto the generic entry of `applyCommand`. This is the ONLY place that knows machine's names; task's CLI and core stay machine-agnostic.
import { ApplyError, type ApplyEntry } from '../apply/applyCommand.js';

function required(env: NodeJS.ProcessEnv, name: string): string {
	const value = env[name];
	if (value === undefined || value.trim() === '') {
		throw new ApplyError(
			`${name} is not set: this adapter runs only as the applier of a machine distribute entry`,
			'Run it through machine distribute (the alias <@task>), never by hand.'
		);
	}
	return value;
}

/**
 * Reads the entry from the environment; every missing or invalid value is an error naming the variable.
 * The actor is MACHINE_LOG_PROPOSER (authenticated); MACHINE_LOG_ORIGIN is never read (not authenticated).
 */
export function readMachineLogEntry(env: NodeJS.ProcessEnv): ApplyEntry {
	const seconds = Number(required(env, 'MACHINE_LOG_AT'));
	if (!Number.isFinite(seconds) || seconds <= 0) {
		throw new ApplyError(`MACHINE_LOG_AT is not an epoch in seconds: ${env.MACHINE_LOG_AT ?? ''}`, 'Update machine on this node.');
	}
	return {
		entryId: required(env, 'MACHINE_LOG_PROPOSAL_ID'),
		at: new Date(seconds * 1000).toISOString(),
		actor: required(env, 'MACHINE_LOG_PROPOSER'),
		self: required(env, 'MACHINE_LOG_SELF'),
	};
}

/** Generic `task apply` options for the entry of this environment (`--entry --at --actor --self`). */
export function machineApplyOptions(env: NodeJS.ProcessEnv): string[] {
	const entry = readMachineLogEntry(env);
	return ['--entry', entry.entryId, '--at', entry.at, '--actor', entry.actor, '--self', entry.self];
}

/** `task apply` exit code -> machine distribute exit code: 3 refused -> 10, 4 unsupported schema -> 75, others unchanged. */
export function toMachineExitCode(taskExitCode: number): number {
	if (taskExitCode === 3) return 10;
	if (taskExitCode === 4) return 75;
	return taskExitCode;
}
