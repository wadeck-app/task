#!/usr/bin/env node
import { ConfigDir, UpdateManager } from '@wadeck-app/shared-cli';
import { logCliInvocation } from '@wadeck-app/shared-cli/CliLogger';
import { resolveOwnBundlePath } from '@wadeck-app/shared-cli/resolveOwnBundlePath';
import { fileURLToPath } from 'node:url';

import {
	appendTaskLog,
	createQueueEventSink,
	getTaskLogDir,
	REMOTE_REMOVED_HINT,
	openResolvedProject,
	readProjectOption,
	resolveProjectFromArgs,
} from '@wadeck-app/task-service';
import type { ProjectOption, ResolvedProject } from '@wadeck-app/task-service';
import { machineApplyOptions, toMachineExitCode } from '@wadeck-app/task-service';
import { declareBeforeFirstDelivery } from './appcore/QueueEventsDeclaration.js';
import { TASK_BUNDLE_NAME } from './release/TaskBundleName.js';
import { parseArgs, usesProjectDirOption } from './cli/args.js';
import type { CommandEnv } from './cli/env.js';
import { STATUS_HELP, taskHelp } from './cli/help.js';
import { ignoredProjectFlagNote, typedProjectFlag } from './cli/ignoredProjectFlag.js';
import { errorOutput, failure } from './cli/output.js';
import type { CommandResult } from './cli/output.js';
import { installUnhandledRejectionHandler } from './cli/unhandledRejection.js';
import { printUpdateNotice } from './cli/updateNotice.js';
import { runCliSubcommand } from './commands/CliSubcommands.js';
import { readApplyClock } from './commands/ApplyCommand.js';
import { describeProjectSelection, runListAllProjects } from './commands/GlobalViewCommands.js';
import { isMigrateHelp, migrateHelp, projectFlagRefusal, runMigrate } from './commands/MigrateCommand.js';
import { runProjectsCommand } from './commands/ProjectsCommand.js';
import { isStatusHelp } from './commands/StatusCommand.js';
import {
	isMigrateStrategy,
	isMigrateStrategyHelp,
	migrateStrategyHelp,
	runMigrateStrategy,
} from './commands/MigrateStrategyCommands.js';
import { isStrategyHelp, parseStrategyInvocation, runStrategy, strategyHelp } from './commands/StrategyCommand.js';
import { distributeHelp, isDistributeHelp, runDistributeInfo } from './commands/DistributeInfoCommand.js';
import { launchWorkerProcess } from './commands/workerProcess.js';
import { PROJECT_COMMANDS, VALID_COMMANDS_HINT } from './commands/projectCommands.js';
import { VERSION } from './version.js';

export type { CommandResult } from './cli/output.js';

export async function runTaskCommand(args: string[], cwd: string): Promise<CommandResult> {
	// `task distribute apply <op> ...`: the applier of a machine distribute entry (the alias <@task> ends with it). The entry comes from
	// the environment (task-service adapter, the only place naming machine's variables); the rest is the generic `task apply`.
	if (args[0] === 'distribute' && args[1] === 'apply') {
		let generic: string[];
		try {
			generic = ['apply', ...args.slice(2), ...machineApplyOptions(process.env)];
		} catch (error) {
			return failure(args.includes('--json'), error);
		}
		const result = await runTaskCommand(generic, cwd);
		return { ...result, exitCode: toMachineExitCode(result.exitCode) };
	}
	// The project flag and TASK_PROJECT are read by the shared SDK. A malformed flag (no value, repeated) is only an error for
	// a command that needs a project: help, status and 'projects' do not look at it, so the error waits until then.
	let projectOption: ProjectOption = { args };
	let projectOptionError: unknown;
	try {
		projectOption = readProjectOption(args);
	} catch (error) {
		projectOptionError = error;
	}
	const { configDir, jsonMode, command, rest } = parseArgs(projectOption.args);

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

	// NET-6: the applier of a machine entry stays a short, pure state write: it neither reads nor clears the update notice.
	if (command !== 'apply') printUpdateNotice();

	// A valid flag typed for a command that never resolves a project is accepted and stripped, but not silently (stderr only, stdout
	// stays untouched). TASK_PROJECT is ambient, so it never triggers the note; a malformed flag keeps its error where one is raised.
	const notScoped =
		!command ||
		command === '--help' ||
		command === '--version' ||
		command === '-V' ||
		command === '-v' ||
		command === 'cli' ||
		command === 'projects' ||
		(command === 'status' && isStatusHelp(rest)) ||
		(command === 'strategy' && (isStrategyHelp(rest) || isMigrateStrategyHelp(rest))) ||
		command === 'serve';
	if (notScoped && projectOptionError === undefined && projectOption.flag !== undefined) {
		const typed = typedProjectFlag(args);
		if (typed !== undefined) process.stderr.write(ignoredProjectFlagNote(typed) + '\n');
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
		return runProjectsCommand(rest, jsonMode);
	}
	// Help needs no project (the listing itself does: it goes through the handler below).
	if (command === 'status' && isStatusHelp(rest)) {
		return { exitCode: 0, output: STATUS_HELP };
	}

	// Prints what this node's admin needs for the distribute plugin: no project.
	if (command === 'distribute') {
		return isDistributeHelp(rest) ? distributeHelp() : runDistributeInfo(rest, jsonMode);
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

	// The strategy commands open the project themselves: a config problem is their answer (a line of the check), not a failure
	// before the command ran. The subcommand is validated first, so a typo fails the same in any folder.
	if (command === 'strategy') {
		if (isStrategyHelp(rest)) return strategyHelp(rest, jsonMode);
		if (isMigrateStrategyHelp(rest)) return migrateStrategyHelp();
		if (isMigrateStrategy(rest)) {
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
				return await runMigrateStrategy(rest.slice(1), jsonMode, migrating, {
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
		const invocation = parseStrategyInvocation(rest, jsonMode);
		if ('exitCode' in invocation) return invocation;
		let resolved: ResolvedProject;
		try {
			if (projectOptionError !== undefined) throw projectOptionError;
			resolved = resolveProjectFromArgs({ cwd, argv: args }).project;
			announceResolution(resolved);
		} catch (error) {
			return failure(jsonMode, error);
		}
		return runStrategy(invocation.sub, jsonMode, resolved, configDir);
	}

	// A removed command is not an unknown one: say so with the fix, before any project is looked up.
	if (command === 'serve') {
		return errorOutput(jsonMode, 'task serve was removed', REMOTE_REMOVED_HINT);
	}

	// Across every registered project: needs no project here.
	if (command === 'list' && rest.includes('--all-projects')) {
		if (projectOptionError !== undefined) return failure(jsonMode, projectOptionError);
		return runListAllProjects(rest, jsonMode, describeProjectSelection(projectOption));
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
		// `task apply` stamps every write with the instant of the entry it applies, never the system clock.
		const applyAt = command === 'apply' ? readApplyClock(args) : undefined;
		const ctx = openResolvedProject(resolved, configDir, applyAt === undefined ? {} : { now: () => applyAt });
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
		return await handler(rest, env);
	} finally {
		// main() exits the process right after: let the queue SDK finish what it has in flight first.
		await env.eventSink.flush?.();
		printReadNotices(env);
		await releaseStorage(env);
	}
}

/**
 * What the reads of a forge project want the user to know without having failed (data served from the cache because the
 * server could not be asked, something left out): one `warning:` line each on stderr, also with --json (stdout stays the result).
 */
function printReadNotices(env: CommandEnv): void {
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
	// NET-6: never from the applier of a machine entry (no updater spawn on that path).
	if (args[0] !== 'apply' && !(args[0] === 'distribute' && args[1] === 'apply')) {
		const bundlePath = resolveOwnBundlePath(TASK_BUNDLE_NAME, fileURLToPath(import.meta.url));
		new UpdateManager('@wadeck-app/task-cli').scheduleBackgroundUpdate(bundlePath, 'task-updater.cjs', VERSION);
	}

	process.exit(exitCode);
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
