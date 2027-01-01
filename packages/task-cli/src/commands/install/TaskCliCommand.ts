// task cli <subcommand> -- meta-commands for managing the task CLI itself.
import { ConfigDir, runSelfCheck } from '@wadeck-app/shared-cli';
import { readChannelFromConfig } from '@wadeck-app/shared-cli/ChannelConfig';
import {
	cliLogsCommand,
	cliRollbackCommand,
	cliUpdateCommand,
	cliVersionCommand,
	warnUnknownArgs,
} from '@wadeck-app/shared-cli/CliMetaCommands';
import { devBuildRefusalMessage, isReleaseVersion } from '@wadeck-app/shared-cli/ReleaseVersion';
import { resolveOwnBundlePath } from '@wadeck-app/shared-cli/resolveOwnBundlePath';
import { isPidAlive, readState, stateFilePath } from '@wadeck-app/shared-updater';
import * as yaml from 'js-yaml';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { TaskConfigLoader, createLocalBackend } from '@wadeck-app/task-core';

import { attemptStagedRegistration, type AppCoreAttempt } from '../../appcore/AppCoreRegistration.js';
import { resolveAppModuleManifest } from '../../appModuleManifest.js';
import { TASK_BUNDLE_NAME } from '../../release/TaskBundleName.js';
import { leftoverPlatformPackageCheck } from '../../cli/process/leftoverPlatformPackage.js';
import { interruptedInstallMessage } from '../../release/updateStateWording.js';
import { defineActorAfterUpdate } from './actorDefinition.js';
import { formatUpdaterLog } from './updateLog.js';
import { launchUpdateProcess } from './workerProcess.js';

// Injected by esbuild at bundle time via define; falls back to package.json in dev mode (tsx).
declare const __TASK_CLI_VERSION__: string;

const PKG_NAME = '@wadeck-app/task-cli';

export function getCurrentTaskVersion(): string {
	try {
		return __TASK_CLI_VERSION__;
	} catch {
		return readSourceVersion();
	}
}

/** The version of a run from the sources, where no bundle constant exists. */
export function readSourceVersion(): string {
	const require = createRequire(import.meta.url);
	return (require('../../../package.json') as { version: string }).version;
}

function getUpdaterPath(): string | null {
	const bundlePath = resolveOwnBundlePath(TASK_BUNDLE_NAME, fileURLToPath(import.meta.url));
	const dir = path.dirname(bundlePath);
	const candidates = [path.join(dir, 'task-updater.cjs'), path.join(dir, 'flow-updater.cjs')];
	for (const candidate of candidates) {
		if (fs.existsSync(candidate)) return candidate;
	}
	return null;
}

// ---- Self-check ----

// Checks are defined inline in runTaskCliSelfCheck below.

// ---- Exported functions (called by TaskIndex.ts switch/case routing) ----

/** The update journal when its install is not finished: 'live' = the installer pid is running, 'interrupted' = it is gone. */
function readApplyingState(): { kind: 'live' | 'interrupted'; pid?: number; message: string } | undefined {
	const state = readState(stateFilePath(ConfigDir.get('task')));
	if (!state || state.status !== 'applying') return undefined;
	if (isPidAlive(state.pid)) {
		return {
			kind: 'live',
			pid: state.pid,
			message: `An update to v${state.targetVersion ?? '?'} is being installed right now (updater pid ${state.pid}).`,
		};
	}
	return { kind: 'interrupted', message: interruptedInstallMessage(state) };
}

export async function runTaskCliVersion(): Promise<void> {
	const current = getCurrentTaskVersion();
	const channel = readChannelFromConfig(ConfigDir.get('task'));
	await cliVersionCommand(PKG_NAME, current, channel);
	// An interrupted install is reported by printUpdateNotice (TaskIndex, before any command runs): a second line here
	// printed it twice (seen with a real killed `npm install -g`, updater.interrupted.integration.test.ts).
}

export async function runTaskCliUpdate(opts: {
	check?: boolean;
	log?: boolean;
	json?: boolean;
	background?: boolean;
	/** Starts the detached update (tests inject it). */
	launch?: (logFile: string) => Promise<{ pid?: number }>;
	rawArgs?: string[];
}): Promise<void> {
	warnUnknownArgs(
		(opts.rawArgs ?? []).filter(a => a.startsWith('-')),
		['--check', '--log', '--json', '--background'],
		'task cli update'
	);
	if (opts.log) {
		process.stdout.write(formatUpdaterLog(ConfigDir.get('task'), opts.json ?? false));
		return;
	}
	if (opts.check) {
		const current = getCurrentTaskVersion();
		const channel = readChannelFromConfig(ConfigDir.get('task'));
		await cliVersionCommand(PKG_NAME, current, channel);
		return;
	}
	const version = getCurrentTaskVersion();
	// A repo-built bundle must never touch the global install (incident 2026-10-24).
	if (!isReleaseVersion(version)) {
		process.stderr.write(`${devBuildRefusalMessage('task', version)}
`);
		process.exit(1);
		return;
	}
	const updaterPath = getUpdaterPath();
	if (!updaterPath) {
		process.stderr.write('Updater bundle not found (dev mode or missing build).\n');
		process.exit(1);
		return;
	}
	// NET-6: an install takes about a minute, over the 30 s of a command run through machine: only trigger it and return.
	if (opts.background) {
		const logFile = path.join(ConfigDir.get('task'), 'logs', 'update-background.log');
		const launch = opts.launch ?? launchUpdateProcess;
		const { pid } = await launch(logFile);
		process.stdout.write(
			`update started${pid === undefined ? '' : ` (pid ${pid})`}; follow with: task cli update --log (output: ${logFile})\n`
		);
		return;
	}
	// Flag manual invocation so the updater bypasses autoUpdate:false in config
	process.env['UPDATER_MANUAL'] = '1';
	await cliUpdateCommand(updaterPath, PKG_NAME);
	delete process.env['UPDATER_MANUAL'];
}

export interface RollbackAppCoreDeps {
	resolveManifest: () => string;
	register: (manifestPath: string) => Promise<AppCoreAttempt>;
}

const defaultRollbackDeps: RollbackAppCoreDeps = {
	resolveManifest: () => resolveAppModuleManifest(),
	register: attemptStagedRegistration,
};

/**
 * shared-cli's rollback only reinstalls the previous package (and exits the process when it cannot): it has no hook,
 * so the wrapper tells app-core afterwards, otherwise a running app-core keeps the rolled-back-from module while the CLI
 * is on the old one. Best effort: the rollback is done at that point, nothing here fails it.
 */
export async function runTaskCliRollback(deps: Partial<RollbackAppCoreDeps> = {}): Promise<void> {
	const { resolveManifest, register } = { ...defaultRollbackDeps, ...deps };
	// The rollback target in update-state.json is only meaningful once the install has ended; an 'applying' journal
	// is either racing a live installer or waiting for the updater's own repair, which knows better what to restore.
	const applying = readApplyingState();
	if (applying !== undefined) {
		// An interrupted install is already described by the notice every command prints first (printUpdateNotice): repeating
		// its sentence here ran two sentences together ("... task cli update Run: task cli update ...", seen on a real
		// killed install).
		const refusal =
			applying.kind === 'live'
				? `${applying.message} Wait for it to end (pid ${applying.pid}), then retry.`
				: 'the previous update was interrupted and the installation is not repaired yet. ' +
					'Run: task cli update (it repairs the installation), then retry if you still need the rollback.';
		process.stderr.write(`[task] Rollback refused: ${refusal}
`);
		process.exit(1);
		return;
	}
	await cliRollbackCommand(PKG_NAME, ConfigDir.get('task'));
	let manifestPath: string;
	try {
		manifestPath = resolveManifest();
	} catch (error) {
		process.stderr.write(
			`app-core: not re-registering the app-module after the rollback: ${error instanceof Error ? error.message : String(error)}\n` +
				'If the rolled-back version ships no app-module, remove the stale one from app-core with: task cli unregister\n'
		);
		return;
	}
	const attempt = await register(manifestPath);
	if (attempt.ok) {
		process.stdout.write(`${attempt.message}\n`);
		return;
	}
	const retry = attempt.message.includes('task cli register') ? '' : ' Fix it, then run: task cli register';
	process.stderr.write(`${attempt.message}${retry}\n`);
}

export async function runTaskCliSelfCheck(): Promise<void> {
	await runSelfCheck([
		// Check 1: Bundle integrity -- verify the local task backend is accessible (task CLI core module)
		async () => {
			try {
				if (typeof createLocalBackend !== 'function') throw new Error('createLocalBackend is not a function');
				return { name: 'Bundle integrity', ok: true };
			} catch (err) {
				return { name: 'Bundle integrity', ok: false, detail: String(err) };
			}
		},
		// Check 2: Config loading -- load task config from a temp directory (no config file present, falls back to defaults)
		async () => {
			try {
				const config = TaskConfigLoader.load({ configDir: os.tmpdir() });
				if (!Array.isArray(config.statuses) || config.statuses.length === 0)
					throw new Error('statuses default is missing or empty');
				return { name: 'Config loading', ok: true };
			} catch (err) {
				return { name: 'Config loading', ok: false, detail: String(err) };
			}
		},
		// Check 3: YAML parsing -- parse a minimal inline YAML definition string
		async () => {
			try {
				const input = ['id: self-check-test', 'steps:', '  - id: step1'].join('\n');
				const parsed = yaml.load(input) as { id?: string; steps?: unknown[] };
				if (parsed?.id !== 'self-check-test')
					throw new Error(`Expected id 'self-check-test', got '${String(parsed?.id)}'`);
				return { name: 'YAML parsing', ok: true };
			} catch (err) {
				return { name: 'YAML parsing', ok: false, detail: String(err) };
			}
		},
		// Check 4: local task backend (temp dir; the label keeps its historical name) -- create and read a task in an isolated temp directory
		async () => {
			let tmpDir: string | undefined;
			try {
				tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-self-check-'));
				// The local backend writes its index to `<tasksDir>/../task-index.json`, so the directory handed
				// to it must be nested inside tmpDir. Passing tmpDir itself would append every
				// self-check run to a shared `<os.tmpdir()>/task-index.json` that nothing cleans up,
				// and findByPrefix below would then search that accumulated index.
				const tasksDir = path.join(tmpDir, 'tasks');
				fs.mkdirSync(tasksDir, { recursive: true });
				const store = createLocalBackend(tasksDir);
				const task = await store.create({ title: 'test task', status: 'backlog' });
				const found = await store.findByPrefix(task.id.slice(0, 4));
				if (found.id !== task.id)
					throw new Error(`findByPrefix returned wrong task: expected ${task.id}, got ${found.id}`);
				return { name: 'TaskStore (temp)', ok: true };
			} catch (err) {
				return { name: 'TaskStore (temp)', ok: false, detail: String(err) };
			} finally {
				if (tmpDir !== undefined) {
					try {
						fs.rmSync(tmpDir, { recursive: true, force: true });
					} catch {
						/* ignore cleanup errors */
					}
				}
			}
		},
		// Check 5: Task config schema -- verify default statuses and priority are present
		async () => {
			try {
				const config = TaskConfigLoader.load({ configDir: os.tmpdir() });
				if (typeof config.defaults.priority !== 'string' || config.defaults.priority.length === 0) {
					throw new Error(`defaults.priority is not a non-empty string: ${config.defaults.priority}`);
				}
				if (!Array.isArray(config.statuses) || config.statuses.length === 0)
					throw new Error('statuses default is missing or empty');
				return { name: 'Task config schema', ok: true };
			} catch (err) {
				return { name: 'Task config schema', ok: false, detail: String(err) };
			}
		},
		// Check 6: an old platform package (the unsigned Go executable) installed on its own survives the update: a warning with the
		// command that removes it, never a failure, and nothing is deleted here
		async () =>
			leftoverPlatformPackageCheck(resolveOwnBundlePath(TASK_BUNDLE_NAME, fileURLToPath(import.meta.url)), {
				stat: target => fs.statSync(target),
				write: line => process.stderr.write(line),
			}),
		// Check 7: after an update only, define the machine actor; it reports, never fails.
		async () => {
			await defineActorAfterUpdate();
			return { name: 'Machine actor', ok: true };
		},
	]);
}

export function printTaskCliHelp(): void {
	process.stdout.write(
		[
			'Usage: task cli <subcommand>',
			'',
			'Subcommands:',
			'  version              Show installed and available version',
			'  update               Force synchronous update (bypass cache)',
			'  update --check       Show available version, do not apply',
			'  update --log [--json]  Print the last 50 updater entries (decisions, applying/rollback, dev-build refusals) from ~/.config/task/logs/',
			'  rollback             Restore the previously installed version and re-register the app-module with app-core',
			'  self-check           Run health checks to verify the CLI bundle is functional',
			"  logs [--follow]      Print today's log from ~/.config/task/logs/",
			'  register [--json]    Tell app-core where the task app-module is (update does it too; app-core absent is not an error); also defines the machine actor task',
			'  unregister [--json]  Remove the task app-module from app-core',
			'  declare-events [--json]  Tell the queue which events task pushes now (done automatically before the first event after an install or update)',
		].join('\n') + '\n'
	);
}

export async function runTaskCliLogs(opts: { follow?: boolean }): Promise<void> {
	await cliLogsCommand(ConfigDir.get('task'), { follow: opts.follow ?? false });
}

export class TaskCliCommand {
	static getCurrentVersion = getCurrentTaskVersion;
	static runVersion = runTaskCliVersion;
	static runUpdate = runTaskCliUpdate;
	static runRollback = runTaskCliRollback;
	static runSelfCheck = runTaskCliSelfCheck;
	static runLogs = runTaskCliLogs;
	static printHelp = printTaskCliHelp;
}
