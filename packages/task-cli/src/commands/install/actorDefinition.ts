// Defines the actor `task` of the machine CLI (a local, unsigned setting), so that an update or `task cli register` is enough.
// Never throws: the result says what happened, and it is logged. The only place of task that runs `machine`.
import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { ConfigDir } from '@wadeck-app/shared-cli/ConfigDir';
import { isReleaseVersion } from '@wadeck-app/shared-cli/ReleaseVersion';
import { appendLog } from '@wadeck-app/shared-updater';

import { VERSION } from '../../version.js';
import { ACTOR_BUNDLE_NAME, actorProgram, actorSetCommand, ownTaskBundlePath } from './actorSetup.js';

/** Set to `off`, task never runs `machine` on its own (the tests rely on it). */
export const ACTOR_SETUP_VAR = 'TASK_ACTOR_SETUP';

// Two calls at most, inside the 30 s the updater gives `cli self-check` (a timeout there rolls the update back).
const MACHINE_TIMEOUT_MS = 5_000;

export interface MachineRun {
	/** Null when the program did not exit by itself (not started, killed at the timeout). */
	code: number | null;
	stdout: string;
	stderr: string;
}

export interface ActorDefinitionDeps {
	env: NodeJS.ProcessEnv;
	platform: NodeJS.Platform;
	execPath: string;
	version: string;
	bundlePath: string;
	run: (program: string, args: string[]) => Promise<MachineRun>;
	log: (level: 'info' | 'warn', message: string) => void;
}

export interface ActorDefinitionResult {
	status:
		| 'defined'
		| 'redefined'
		| 'unchanged'
		| 'not-installed'
		| 'too-old'
		| 'foreign'
		| 'failed'
		| 'skipped-dev-build'
		| 'switched-off';
	message: string;
	fix?: string;
}

/** The statuses where the user has something to do. */
export const needsAttention = (result: ActorDefinitionResult): boolean =>
	result.status === 'too-old' || result.status === 'foreign' || result.status === 'failed';

export const describeActorResult = (result: ActorDefinitionResult): string =>
	`actor task: ${result.message}${result.fix === undefined ? '' : ` Fix: ${result.fix}`}`;

/** How to start `machine` without a shell, or undefined when it is not installed. */
export function findMachine(
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
	execPath: string
): { program: string; args: string[] } | undefined {
	const value = env['PATH'] ?? env['Path'] ?? '';
	// Next to node too: a command run remotely may get a PATH without the global npm folder.
	const dirs = [...value.split(path.delimiter).filter(dir => dir !== ''), path.dirname(execPath)];
	for (const dir of dirs) {
		if (platform === 'win32') {
			// The npm shim `machine.cmd` needs a shell: run the script it points to.
			const script = path.join(dir, 'node_modules', '@wadeck-app', 'machine-cli', 'bin', 'machine.js');
			if (fs.existsSync(path.join(dir, 'machine.cmd')) && fs.existsSync(script)) {
				return { program: execPath, args: [script] };
			}
			const exe = path.join(dir, 'machine.exe');
			if (fs.existsSync(exe)) return { program: exe, args: [] };
			continue;
		}
		const file = path.join(dir, 'machine');
		if (!fs.existsSync(file)) continue;
		const real = fs.realpathSync(file);
		const isNode = real.endsWith('.js') || /^#!.*\bnode\b/.test(fs.readFileSync(real, 'utf8').slice(0, 100));
		return isNode ? { program: execPath, args: [real] } : { program: file, args: [] };
	}
	return undefined;
}

export function runMachine(program: string, args: string[]): Promise<MachineRun> {
	return new Promise(resolve => {
		execFile(program, args, { timeout: MACHINE_TIMEOUT_MS, windowsHide: true }, (error, stdout, stderr) => {
			if (error === null) return resolve({ code: 0, stdout, stderr });
			if (error.killed) {
				return resolve({ code: null, stdout, stderr: `timed out after ${MACHINE_TIMEOUT_MS} ms. ${stderr}` });
			}
			const code = typeof error.code === 'number' ? error.code : null;
			resolve({ code, stdout, stderr: stderr === '' && stdout === '' ? error.message : stderr });
		});
	});
}

function defaultDeps(): ActorDefinitionDeps {
	return {
		env: process.env,
		platform: process.platform,
		execPath: process.execPath,
		version: VERSION,
		bundlePath: ownTaskBundlePath(),
		run: runMachine,
		log: (level, message) => appendLog(ConfigDir.get('task'), level, message),
	};
}

/** Installed by npm: `.../@wadeck-app/task-cli/task.cjs`. Anything else is a source checkout or a test bundle. */
function isInstalledBundle(bundlePath: string): boolean {
	const dir = path.dirname(bundlePath);
	return path.basename(dir) === 'task-cli' && path.basename(path.dirname(dir)) === '@wadeck-app';
}

/** `[<node>, <...>/task-actor.cjs]` is a definition task made; anything else was chosen by someone. */
function isTaskDefinition(command: string[]): boolean {
	return command.length === 2 && command[1]!.split(/[\\/]/).pop() === ACTOR_BUNDLE_NAME;
}

function readDefinition(stdout: string): string[] | undefined {
	const parsed = JSON.parse(stdout) as { actors?: unknown };
	if (!Array.isArray(parsed.actors)) throw new Error('no "actors" list');
	const actor = (parsed.actors as { name?: unknown; command?: unknown }[]).find(a => a.name === 'task');
	if (actor === undefined) return undefined;
	if (!Array.isArray(actor.command)) throw new Error('the actor "task" has no "command" list');
	return actor.command.map(String);
}

const TOO_OLD = /unknown command \\*"actor|unknown actor operation/;

async function define(deps: ActorDefinitionDeps): Promise<ActorDefinitionResult> {
	if (deps.env[ACTOR_SETUP_VAR] === 'off') {
		return { status: 'switched-off', message: `not defined, ${ACTOR_SETUP_VAR}=off.` };
	}
	if (!isReleaseVersion(deps.version) || !isInstalledBundle(deps.bundlePath)) {
		return { status: 'skipped-dev-build', message: `not defined, ${deps.version} is not an installed release.` };
	}
	const program = actorProgram(deps.execPath, deps.bundlePath);
	const command = actorSetCommand(program);
	if (!fs.existsSync(program[1])) {
		return {
			status: 'failed',
			message: `${program[1]} does not exist (damaged install).`,
			fix: 'npm install -g @wadeck-app/task-cli, then: task cli register',
		};
	}
	const machine = findMachine(deps.env, deps.platform, deps.execPath);
	if (machine === undefined) {
		return {
			status: 'not-installed',
			message: 'not defined, "machine" is not installed (not found in PATH nor next to node).',
		};
	}
	const failed = (what: string, run: MachineRun): ActorDefinitionResult => {
		const output = `${run.stderr} ${run.stdout}`.trim();
		if (TOO_OLD.test(output)) {
			return {
				status: 'too-old',
				message: 'not defined, this "machine" is too old for "machine actor set".',
				fix: 'machine cli update, then: task cli register',
			};
		}
		return {
			status: 'failed',
			message: `${what} failed (exit ${run.code ?? 'none'}): ${output}`,
			fix: `${command} (or, once the cause is fixed: task cli register)`,
		};
	};
	const call = (args: string[]): Promise<MachineRun> => deps.run(machine.program, [...machine.args, ...args]);

	const listed = await call(['actor', 'list', '--json']);
	if (listed.code !== 0) return failed('"machine actor list"', listed);
	let current: string[] | undefined;
	try {
		current = readDefinition(listed.stdout);
	} catch (error) {
		return failed(`reading "machine actor list --json" (not the expected JSON: ${String(error)})`, listed);
	}
	if (current !== undefined) {
		if (current.length === 2 && current[0] === program[0] && current[1] === program[1]) {
			return { status: 'unchanged', message: 'already defined.' };
		}
		if (!isTaskDefinition(current)) {
			return {
				status: 'foreign',
				message: `left as it is: it runs ${JSON.stringify(current)}, which task did not define.`,
				fix: `to use the task actor (this replaces yours): ${command}`,
			};
		}
	}
	const set = await call(['actor', 'set', 'task', '--', ...program]);
	if (set.code !== 0) return failed('"machine actor set"', set);
	const status = current === undefined ? 'defined' : 'redefined';
	return { status, message: `${status}: ${JSON.stringify(program)}.` };
}

export async function defineTaskActor(deps: ActorDefinitionDeps = defaultDeps()): Promise<ActorDefinitionResult> {
	let result: ActorDefinitionResult;
	try {
		result = await define(deps);
	} catch (error) {
		result = {
			status: 'failed',
			message: error instanceof Error ? error.message : String(error),
			fix: 'fix the cause, then: task cli register',
		};
	}
	if (result.status !== 'switched-off' && result.status !== 'skipped-dev-build') {
		try {
			deps.log(needsAttention(result) ? 'warn' : 'info', describeActorResult(result));
		} catch (error) {
			process.stderr.write(`actor task: could not write the task log: ${String(error)}\n`);
		}
	}
	return result;
}

/**
 * Run by `cli self-check` when the updater started it (it sets UPDATER_SELF_CHECK_CMD): the only code of the NEW version the
 * updater of the previous one runs. Never fails the check: a failed self-check rolls the update back.
 */
export async function defineActorAfterUpdate(
	env: NodeJS.ProcessEnv = process.env,
	defineActor: () => Promise<ActorDefinitionResult> = () => defineTaskActor()
): Promise<void> {
	if (env['UPDATER_SELF_CHECK_CMD'] === undefined) return;
	const result = await defineActor();
	if (needsAttention(result)) process.stderr.write(`${describeActorResult(result)}\n`);
}
