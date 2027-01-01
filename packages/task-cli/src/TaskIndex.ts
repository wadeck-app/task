#!/usr/bin/env node
import { ConfigDir, UpdateManager } from '@wadeck-app/shared-cli';
import { logCliInvocation } from '@wadeck-app/shared-cli/CliLogger';
import { resolveOwnBundlePath } from '@wadeck-app/shared-cli/resolveOwnBundlePath';
import { fileURLToPath } from 'node:url';

import {
	appendTaskLog,
	createQueueEventSink,
	getTaskLogDir,
	openResolvedProject,
	readProjectOption,
	resolveProjectFromArgs,
	setConfigWarningHandler,
	storageWarnings,
} from '@wadeck-app/task-service';
import type { ProjectOption, ResolvedProject, TaskPluginRegistry } from '@wadeck-app/task-service';
import { declareBeforeFirstDelivery } from './appcore/QueueEventsDeclaration.js';
import { TASK_BUNDLE_NAME } from './release/TaskBundleName.js';
import { parseArgs, usesProjectDirOption } from './cli/parsing/args.js';
import type { CommandEnv } from './cli/parsing/env.js';
import { exitAfterOutput } from './cli/process/exitAfterOutput.js';
import { PROJECTS_HELP, STATUS_HELP, TYPE_HELP, taskHelp } from './cli/parsing/help.js';
import { printTaskCliHelp } from './commands/install/TaskCliCommand.js';
import { ignoredProjectFlagNote, typedProjectFlag } from './cli/parsing/ignoredProjectFlag.js';
import { errorOutput, failure } from './cli/io/output.js';
import type { CommandResult } from './cli/io/output.js';
import { installUnhandledRejectionHandler } from './cli/process/unhandledRejection.js';
import { printUpdateNotice } from './cli/process/updateNotice.js';
import { runCliSubcommand } from './commands/install/CliSubcommands.js';
import { manifestOutput, withReceipts } from './commands/storage/DistributedCommands.js';
import { describeProjectSelection, runListAllProjects } from './commands/projects/GlobalViewCommands.js';
import { isMigrateHelp, migrateHelp, projectFlagRefusal, runMigrate } from './commands/storage/MigrateCommand.js';
import { runProjectsCommand } from './commands/projects/ProjectsCommand.js';
import { isStatusHelp } from './commands/tasks/StatusCommand.js';
import {
	isMigrateStorage,
	isMigrateStorageHelp,
	migrateStorageHelp,
	runMigrateStorage,
} from './commands/storage/MigrateStorageCommands.js';
import { isStorageHelp, parseStorageInvocation, runStorage, storageHelp } from './commands/storage/StorageCommand.js';
import { launchWorkerProcess } from './commands/install/workerProcess.js';
import { PROJECT_COMMANDS, VALID_COMMANDS_HINT } from './commands/projectCommands.js';
import { asksHelp, helpKey, renderHelp } from './cli/parsing/commandHelp.js';
import { removedAssignmentCommand } from './commands/removedCommands.js';
import { VERSION } from './version.js';

export type { CommandResult } from './cli/io/output.js';

/** Commands that handed tasks to another machine or applied replicated entries: removed, answered with what to use instead. */
const REMOVED_HAND_OFF_COMMANDS: ReadonlySet<string> = new Set(['assign', 'results', 'distribute', 'apply']);
const REMOVED_HAND_OFF_HINT =
	'Record who is responsible with `task set-assignee <id> <name>` (a worker takes a task with `task next` or `set-assignee --lease`) and write progress or results with `task comment <id> <text>`.';

const SERVE_REMOVED_HINT = '`task serve` was removed; use the storage directly (local, github, gitlab).';

/** The long reference some commands have besides their short help; `--help` prints both. */
function detailedHelp(key: string): string | undefined {
	if (key === 'storage') return storageHelp().output;
	if (key === 'storage migrate') return migrateStorageHelp().output;
	if (key === 'migrate') return migrateHelp().output;
	if (key === 'status') return STATUS_HELP;
	if (key === 'type') return TYPE_HELP;
	if (key === 'projects') return PROJECTS_HELP;
	return undefined;
}

export async function runTaskCommand(
	args: string[],
	cwd: string,
	/** Tests: the plugins the project is opened with. */
	deps: { registry?: TaskPluginRegistry } = {}
): Promise<CommandResult> {
	// A deprecated key in a config file is said on stderr (stdout stays the result), once per invocation.
	setConfigWarningHandler(message => process.stderr.write(`warning: ${message}\n`));

	// The project flag and TASK_PROJECT are read by the shared SDK. A malformed flag (no value, repeated) is only an error for
	// a command that needs a project: help, status and 'projects' do not look at it, so the error waits until then.
	let projectOption: ProjectOption = { args };
	let projectOptionError: unknown;
	try {
		projectOption = readProjectOption(args);
	} catch (error) {
		projectOptionError = error;
	}
	const { configDir, jsonMode, command, rest, noWait } = parseArgs(projectOption.args);

	// Log every CLI invocation to ~/.config/task/logs/YYYY-MM-DD.ndjson
	try {
		logCliInvocation(ConfigDir.get('task'), 'task', args);
	} catch {
		/* never block the CLI on logging failure */
	}

	// The CLI does not reject unknown options in general: without this, `--project-dir x` would be taken for an argument and the command
	// would silently run on the project of the cwd, which may not be the one the user meant.
	if (usesProjectDirOption(args)) {
		return errorOutput(
			jsonMode,
			'unknown option: --project-dir',
			'Select the project with -p <id|name|alias> or run from a registered folder (register one with: project add "<dir>")'
		);
	}

	printUpdateNotice();

	// A valid flag typed for a command that never resolves a project is accepted and stripped, but not silently (stderr only, stdout
	// stays untouched). TASK_PROJECT is ambient, so it never triggers the note; a malformed flag keeps its error where one is raised.
	const helpOf = command !== undefined && asksHelp(rest) ? helpKey(command, rest) : undefined;
	const notScoped =
		helpOf !== undefined ||
		!command ||
		command === '--help' ||
		command === '--version' ||
		command === '-V' ||
		command === '-v' ||
		command === 'cli' ||
		command === 'projects' ||
		(command === 'status' && isStatusHelp(rest)) ||
		(command === 'storage' && (isStorageHelp(rest) || isMigrateStorageHelp(rest))) ||
		command === 'serve' ||
		command === 'strategy' ||
		command === 'claim' ||
		command === 'release' ||
		REMOVED_HAND_OFF_COMMANDS.has(command);
	if (notScoped && projectOptionError === undefined && projectOption.flag !== undefined) {
		const typed = typedProjectFlag(args);
		if (typed !== undefined) process.stderr.write(ignoredProjectFlagNote(typed) + '\n');
	}

	// --help of any command or subcommand: needs no project and runs nothing.
	if (helpOf !== undefined) {
		// The `task cli` reference is printed, not returned.
		if (helpOf === 'cli') printTaskCliHelp();
		const detail = detailedHelp(helpOf);
		return { exitCode: 0, output: detail === undefined ? renderHelp(helpOf) : `${renderHelp(helpOf)}\n\n${detail}` };
	}
	if (!command || command === '--help') {
		return { exitCode: 0, output: taskHelp() };
	}
	if (command === '--version' || command === '-V' || command === '-v') {
		return { exitCode: 0, output: VERSION };
	}
	if (command === 'cli') {
		return runCliSubcommand(rest, jsonMode);
	}
	if (command === 'projects') {
		return runProjectsCommand(rest, jsonMode, deps.registry);
	}
	// Help needs no project (the listing itself does: it goes through the handler below).
	if (command === 'status' && isStatusHelp(rest)) {
		return { exitCode: 0, output: STATUS_HELP };
	}

	// Migration names its two projects itself (--from, --to): no project of its own, so -p is refused (it would name a third one),
	// TASK_PROJECT is not read. The events (one summary, the per-task ones with --emit-events) go through the same queue sink.
	if (command === 'migrate') {
		if (isMigrateHelp(rest)) return migrateHelp();
		// `--in-place` is the exception: one project changes storage, so it is the project in scope (-p, TASK_PROJECT, the cwd).
		const inPlace = rest.includes('--in-place');
		if (!inPlace && (projectOptionError !== undefined || projectOption.flag !== undefined)) {
			return projectFlagRefusal(jsonMode);
		}
		return runMigrate(rest, jsonMode, {
			configDir,
			cwd,
			resolveOwnProject: () => {
				if (projectOptionError !== undefined) throw projectOptionError;
				const resolved = resolveProjectFromArgs({ cwd, argv: args }).project;
				announceResolution(resolved);
				return resolved;
			},
			makeSink: () =>
				declareBeforeFirstDelivery(
					createQueueEventSink({ getLogDir: () => getTaskLogDir(ConfigDir.get('task')) }),
					{ configDir: ConfigDir.get('task'), taskVersion: VERSION }
				),
		});
	}

	// The storage commands open the project themselves: a config problem is their answer (a line of the check), not a failure
	// before the command ran. The subcommand is validated first, so a typo fails the same in any folder.
	if (command === 'storage') {
		if (isStorageHelp(rest)) return storageHelp(rest, jsonMode);
		if (rest[0] === 'manifest') {
			return rest.length === 1
				? manifestOutput()
				: errorOutput(jsonMode, `unexpected argument: ${rest[1]}`, 'Usage: task storage manifest');
		}
		if (isMigrateStorageHelp(rest)) return migrateStorageHelp();
		if (isMigrateStorage(rest)) {
			let migrating: ResolvedProject;
			try {
				if (projectOptionError !== undefined) throw projectOptionError;
				migrating = resolveProjectFromArgs({ cwd, argv: args }).project;
				announceResolution(migrating);
			} catch (error) {
				return failure(jsonMode, error);
			}
			// The worker and `log --follow` end cleanly when the process is asked to (Ctrl+C, SIGTERM): the worker finishes its move and pauses.
			const stop = new AbortController();
			const onSignal = (): void => stop.abort();
			const endless = rest[1] === 'worker' || rest[1] === 'log';
			if (endless) {
				process.once('SIGINT', onSignal);
				process.once('SIGTERM', onSignal);
			}
			try {
				return await runMigrateStorage(rest.slice(1), jsonMode, migrating, {
					configDir,
					launch: launchWorkerProcess,
					out: text =>
						process.stdout.write(`${text}
`),
					warn: text =>
						process.stderr.write(`${text}
`),
					sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
					signal: stop.signal,
					makeSink: () =>
						declareBeforeFirstDelivery(
							createQueueEventSink({ getLogDir: () => getTaskLogDir(ConfigDir.get('task')) }),
							{ configDir: ConfigDir.get('task'), taskVersion: VERSION }
						),
				});
			} finally {
				process.off('SIGINT', onSignal);
				process.off('SIGTERM', onSignal);
			}
		}
		const invocation = parseStorageInvocation(rest, jsonMode);
		if ('exitCode' in invocation) return invocation;
		let resolved: ResolvedProject;
		try {
			if (projectOptionError !== undefined) throw projectOptionError;
			resolved = resolveProjectFromArgs({ cwd, argv: args }).project;
			announceResolution(resolved);
		} catch (error) {
			return failure(jsonMode, error);
		}
		return runStorage(invocation.sub, jsonMode, resolved, configDir);
	}

	// A removed command is not an unknown one: say so with the fix, before any project is looked up.
	if (command === 'serve') {
		return errorOutput(jsonMode, 'task serve was removed', SERVE_REMOVED_HINT);
	}

	if (command === 'strategy') {
		return errorOutput(
			jsonMode,
			'task strategy was renamed task storage',
			`Run: ${['task storage', ...rest].join(' ')}`
		);
	}

	if (command === 'claim' || command === 'release') {
		return removedAssignmentCommand(command, rest, jsonMode);
	}

	if (REMOVED_HAND_OFF_COMMANDS.has(command)) {
		return errorOutput(jsonMode, `task ${command} was removed`, REMOVED_HAND_OFF_HINT);
	}

	// Across every registered project: needs no project here.
	if (command === 'list' && rest.includes('--all-projects')) {
		if (projectOptionError !== undefined) return failure(jsonMode, projectOptionError);
		return runListAllProjects(rest, jsonMode, describeProjectSelection(projectOption), deps.registry);
	}

	// Checked before the project is looked up: an unknown command fails the same way in any folder.
	const handler = PROJECT_COMMANDS.get(command);
	if (handler === undefined) {
		return errorOutput(jsonMode, `unknown command: ${command}`, VALID_COMMANDS_HINT);
	}

	let env: CommandEnv;
	try {
		if (projectOptionError !== undefined) throw projectOptionError;
		const resolved = resolveProjectFromArgs({ cwd, argv: args }).project;
		announceResolution(resolved);
		const ctx = openResolvedProject(resolved, configDir, {
			...(deps.registry === undefined ? {} : { registry: deps.registry }),
			wait: noWait !== true,
			// At once: a write that waits on a blocked machine would hide them until it ends.
			onWarning: warning => process.stderr.write(`warning: ${warning}\n`),
			// Said before the wait: an interrupted command leaves the id on screen.
			...(noWait === true
				? {}
				: {
						onSubmitted: id =>
							process.stderr.write(
								`sent ${id}, waiting for the machines (interrupting does not cancel the write)\n`
							),
					}),
		});
		if (noWait === true && ctx.submitsWrites !== true) {
			await ctx.dispose?.();
			return errorOutput(
				jsonMode,
				'--no-wait applies only to a project whose storage is allowlist-distribute',
				'Remove --no-wait: the writes of this project are applied at once.'
			);
		}
		env = {
			command,
			jsonMode,
			ctx,
			// The first event of the process declares the task events to the queue, unless the marker says it was done.
			eventSink: declareBeforeFirstDelivery(
				createQueueEventSink({ getLogDir: () => getTaskLogDir(ConfigDir.get('task')) }),
				{ configDir: ConfigDir.get('task'), taskVersion: VERSION }
			),
		};
	} catch (error) {
		return failure(jsonMode, error);
	}

	try {
		const result = await handler(rest, env);
		if (noWait === true && result.exitCode === 0) {
			process.stderr.write('warning: --no-wait had no effect: this command sent no write\n');
		}
		return withReceipts(result, env.ctx);
	} finally {
		// main() exits the process right after: let the queue SDK finish what it has in flight first.
		await env.eventSink.flush?.();
		await printReadNotices(env);
		await releaseStorage(env);
	}
}

/**
 * What the reads of a forge project want the user to know without having failed (data served from the cache because the
 * server could not be asked, something left out): one `warning:` line each on stderr, also with --json (stdout stays the result).
 */
async function printReadNotices(env: CommandEnv): Promise<void> {
	if (env.ctx.submitsWrites === true) {
		for (const warning of [...storageWarnings(env.ctx), ...((await env.ctx.liveWarnings?.()) ?? [])]) {
			process.stderr.write(`warning: ${warning.text}. ${warning.fix ?? ''}\n`);
		}
	}
	for (const notice of env.ctx.takeNotices?.() ?? []) {
		process.stderr.write(`warning: ${notice.text}\n`);
	}
}

/** The backend of the context is released once the command is done; a failure to do so never changes the result, but is not silent. */
async function releaseStorage(env: CommandEnv): Promise<void> {
	try {
		await env.ctx.dispose?.();
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		process.stderr.write(
			`warning: could not release the storage of project ${env.ctx.project.name}: ${reason} (task cli logs has the details)\n`
		);
		try {
			appendTaskLog(
				getTaskLogDir(ConfigDir.get('task')),
				'warn',
				`dispose of project ${env.ctx.project.name} failed: ${reason}`
			);
		} catch {
			/* the warning above was already given; a log that cannot be written must not hide the command result */
		}
	}
}

/** How the project was found goes to the task log (Decision #12b). */
function announceResolution(resolved: ResolvedProject): void {
	appendTaskLog(getTaskLogDir(ConfigDir.get('task')), 'info', resolved.logLine);
}

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	const { exitCode, output } = await runTaskCommand(args, process.cwd());
	if (exitCode === 0) {
		if (output.length > 0) process.stdout.write(output + '\n');
	} else {
		if (output.length > 0) process.stderr.write(output + '\n');
	}

	// Schedule background updater after command completes. Passing VERSION: shared-cli spawns nothing for a repo-built dev bundle.
	const bundlePath = resolveOwnBundlePath(TASK_BUNDLE_NAME, fileURLToPath(import.meta.url));
	new UpdateManager('@wadeck-app/task-cli').scheduleBackgroundUpdate(bundlePath, 'task-updater.cjs', VERSION);

	await exitAfterOutput(exitCode);
}

const isEntryPoint =
	process.argv[1] !== undefined &&
	(process.argv[1] === fileURLToPath(import.meta.url) ||
		process.argv[1].endsWith('TaskIndex.js') ||
		process.argv[1].endsWith('TaskIndex.ts'));

if (isEntryPoint) {
	// The backend port is async: an operation nobody awaited must stop the command (exit 1, actionable message), not vanish.
	installUnhandledRejectionHandler();
	main().catch(error => {
		process.stderr.write(`Error: ${String(error)}\n`);
		process.exit(1);
	});
}
