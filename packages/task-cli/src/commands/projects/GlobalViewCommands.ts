// The cross-project views of the CLI: `task list --all-projects` and `task projects summary`. They need no project:
// parsing and output only, over summarizeProjects / listTasksAcrossProjects (the same reads as the app-module's global view).
import { listTasksAcrossProjects, storageWarnings, summarizeProjects } from '@wadeck-app/task-service';
import type {
	ProjectOption,
	ProjectOverview,
	ProjectsSummary,
	TasksAcrossProjects,
	TaskPluginRegistry,
	TaskServiceContext,
} from '@wadeck-app/task-service';

import { errorOutput, failure, jsonResult } from '../../cli/io/output.js';
import type { CommandResult } from '../../cli/io/output.js';

export const LIST_ALL_PROJECTS_USAGE = 'Usage: task list --all-projects [--all] [--json]';
export const SUMMARY_USAGE = 'Usage: task projects summary [--json]';

const NO_PROJECT_TEXT = '(no project registered -- register one with the project CLI: project add <dir>)';

/** Flags of the per-project `task list` that make no sense across projects, with why. */
const INCOMPATIBLE_FLAGS: ReadonlyMap<string, string> = new Map([
	['--follow', 'a live view across projects is not supported'],
	['-f', 'a live view across projects is not supported'],
	['--tree', 'the hierarchy of one project cannot be drawn across projects'],
	['--parent', 'a task id belongs to one project'],
	['--status', 'statuses belong to one project'],
	['--assignee', 'the filters and the order of one project are not merged across projects'],
	['--unassigned', 'the filters and the order of one project are not merged across projects'],
	['--available', 'the filters and the order of one project are not merged across projects'],
	['--actionable', 'what is actionable depends on the statuses and links of one project'],
	['--open', 'what is open depends on the statuses of one project'],
	['--as', 'the worker name only matters for one project'],
	['--priority', 'priorities belong to one project'],
	['--label', 'labels belong to one project'],
	['--order', 'the filters and the order of one project are not merged across projects'],
	['--limit', 'the filters and the order of one project are not merged across projects'],
	['--fresh', 'it applies to the one project whose storage keeps a cache'],
]);

/** What chose a single project for this run: an explicit choice contradicts `--all-projects`. */
export interface ProjectSelection {
	explicit?: { name: '--project' | 'TASK_PROJECT'; description: string };
}

/**
 * Reads the project sources that contradict `--all-projects`: `-p` / `--project`, then TASK_PROJECT. Both come from the SDK's
 * `readProjectOption` (a blank variable is already unset there).
 */
export function describeProjectSelection(option: ProjectOption): ProjectSelection {
	if (option.flag !== undefined) {
		return { explicit: { name: '--project', description: '--project' } };
	}
	if (option.env !== undefined) {
		return { explicit: { name: 'TASK_PROJECT', description: 'the TASK_PROJECT environment variable' } };
	}
	return {};
}

/** Text mode only (the JSON answer carries `registryProblem`): the shared registry that could not be read, so no project is listed. One line, on stderr. */
function registryNote(registryProblem: string | undefined): void {
	if (registryProblem !== undefined) {
		process.stderr.write(
			`Warning: the shared project registry was not read, so no project is listed: ${registryProblem}\n`
		);
	}
}

/**
 * What a project wants the user to know although its read did not fail: the pending or blocked writes of a distributed
 * project and the read notices, one `warning: <project>:` line each on stderr (stdout stays the result, also with --json).
 * Said before the project is released. Deprecated config keys are not here: the config warning handler already printed them.
 */
async function reportProject(context: TaskServiceContext): Promise<void> {
	const texts: string[] = [];
	if (context.submitsWrites === true) {
		for (const warning of [...storageWarnings(context), ...((await context.liveWarnings?.()) ?? [])]) {
			texts.push(`${warning.text}. ${warning.fix ?? ''}`);
		}
	}
	texts.push(...(context.takeNotices?.() ?? []).map(notice => notice.text));
	for (const text of texts) {
		process.stderr.write(`warning: ${context.project.name}: ${text}\n`);
	}
}

function table(header: string[], rows: string[][]): string {
	const widths = header.map((title, column) => Math.max(title.length, ...rows.map(row => row[column]!.length)));
	const line = (cells: string[]): string =>
		cells
			.map((cell, column) => (column === cells.length - 1 ? cell : cell.padEnd(widths[column]!)))
			.join('  ')
			.trimEnd();
	return [line(header), ...rows.map(line)].join('\n');
}

/**
 * `task list --all-projects [--all]` over every registered project. Text: a Project column, unreadable projects on
 * stderr (the others are still listed), as is what each project reports (see reportProject); `--json`: the service answer as it is (tasks tagged with their project,
 * `readableCount`, `unreadable`). Exit 1 only when projects are registered and none can be read.
 */
export async function runListAllProjects(
	rest: string[],
	jsonMode: boolean,
	selection: ProjectSelection = {},
	registry?: TaskPluginRegistry
): Promise<CommandResult> {
	let showAll = false;
	for (const arg of rest) {
		if (arg === '--all-projects') continue;
		if (arg === '--all') {
			showAll = true;
		} else if (INCOMPATIBLE_FLAGS.has(arg)) {
			return errorOutput(
				jsonMode,
				`--all-projects cannot be combined with ${arg}: ${INCOMPATIBLE_FLAGS.get(arg)}`,
				'Run `task list` in one project for that, or drop the flag.'
			);
		} else if (arg.startsWith('-')) {
			return errorOutput(jsonMode, `unknown flag: ${arg}`, LIST_ALL_PROJECTS_USAGE);
		}
	}
	if (selection.explicit !== undefined) {
		const { description, name } = selection.explicit;
		return errorOutput(
			jsonMode,
			`--all-projects cannot be combined with ${description}: one project and all projects contradict`,
			`${name.startsWith('--') ? 'Drop' : 'Unset'} ${name}, or drop --all-projects to list that one project.`
		);
	}
	let answer: TasksAcrossProjects;
	try {
		answer = await listTasksAcrossProjects({
			showAll,
			beforeDispose: reportProject,
			...(registry === undefined ? {} : { registry }),
		});
	} catch (error) {
		return failure(jsonMode, error);
	}
	if (jsonMode) return jsonResult(answer);

	for (const project of answer.unreadable) {
		process.stderr.write(`Warning: project ${project.path} not listed: ${project.error}\n`);
	}
	registryNote(answer.registryProblem);
	if (answer.readableCount === 0) {
		return { exitCode: 0, output: NO_PROJECT_TEXT };
	}
	if (answer.tasks.length === 0) {
		return {
			exitCode: 0,
			output: `(no task in the ${answer.readableCount} readable project(s)${showAll ? '' : '; --all also shows the closed ones'})`,
		};
	}
	const rows = answer.tasks.map(task => [task.project.name, task.id, task.status, task.title]);
	return { exitCode: 0, output: table(['PROJECT', 'ID', 'STATUS', 'TITLE'], rows) };
}

function projectLine(project: ProjectOverview): string[] {
	const figures =
		project.error === null ? `${project.open} open / ${project.total} total` : `[unreadable: ${project.error}]`;
	return [project.name, figures, project.path];
}

function summaryText(summary: ProjectsSummary): string {
	if (summary.projects.length === 0) return NO_PROJECT_TEXT;
	const plural = summary.readableCount === 1 ? 'project' : 'projects';
	const unreadable = summary.projects.length - summary.readableCount;
	const lines = [
		`${summary.open} open / ${summary.total} total in ${summary.readableCount} ${plural}${unreadable > 0 ? ` (${unreadable} unreadable, not counted)` : ''}`,
	];
	if (summary.byStatus.length > 0) {
		lines.push(`By status: ${summary.byStatus.map(entry => `${entry.status} ${entry.count}`).join(', ')}`);
	}
	lines.push('', table(['PROJECT', 'TASKS', 'PATH'], summary.projects.map(projectLine)));
	return lines.join('\n');
}

/**
 * `task projects summary`: totals, then one line per registered project (an unreadable one with its reason). Exit 1
 * only when projects are registered and none can be read.
 */
export async function runProjectsSummary(
	rest: string[],
	jsonMode: boolean,
	registry?: TaskPluginRegistry
): Promise<CommandResult> {
	if (rest.length > 0) {
		return errorOutput(jsonMode, `unexpected argument: ${rest[0]}`, SUMMARY_USAGE);
	}
	try {
		const summary = await summarizeProjects({
			beforeDispose: reportProject,
			...(registry === undefined ? {} : { registry }),
		});
		if (jsonMode) return jsonResult(summary);
		registryNote(summary.registryProblem);
		return { exitCode: 0, output: summaryText(summary) };
	} catch (error) {
		return failure(jsonMode, error);
	}
}
