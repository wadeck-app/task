// Cross-project reads: what every registered project holds, for the callers that show them together.
import type { TaskServiceContext } from '../context/context.js';
import type { TaskPluginRegistry } from '../plugins/kinds.js';
import { NoReadableProjectsError } from '../errors.js';
import type { ProjectFailure } from '../errors.js';
import { listTasks } from '../tasks/read/listTasks.js';
import type { LabelledSummary } from '../tasks/read/listTasks.js';
import type { ListKnownProjectsOptions, ProjectPriorityLevel } from './knownProjects.js';
import { isRemoteFailure } from '../describeError.js';
import { describeProblem, inspectKnownProjects } from './projectsHealth.js';
import { countTasksByStatus } from '../tasks/read/taskStats.js';
import type { StatusCount } from '../tasks/read/taskStats.js';

/** One registered project and what it holds. */
export interface ProjectOverview {
	/** Id in the shared project registry. */
	id: string;
	/** Registry name. */
	name: string;
	/** Favorite in the registry. */
	favorite: boolean;
	/** Registry priority, `normal` when none. */
	priority: ProjectPriorityLevel;
	path: string;
	/** The directory exists. */
	exists: boolean;
	/** Tasks in a non-terminal status; null when the project cannot be read. */
	open: number | null;
	/** Every task, closed ones included; null when the project cannot be read. */
	total: number | null;
	/** Tasks per status (see {@link countTasksByStatus}); empty when the project cannot be read. */
	byStatus: StatusCount[];
	/** Why the project cannot be read (broken parent chain, data split between the registry and the old folder, config.yml invalid), with the fix when there is one; null when it can. */
	error: string | null;
}

export interface ProjectsSummary {
	/** Every registered project, in importance order (favorites, priority, name), unreadable ones included. */
	projects: ProjectOverview[];
	/** Projects that could be read: the ones the totals count. */
	readableCount: number;
	open: number;
	total: number;
	/** Statuses summed over the readable projects. */
	byStatus: StatusCount[];
	/** Present only when the shared registry could not be read: why. */
	registryProblem?: string;
}

/** The figures of one project's tasks. */
export async function summarizeProject(
	ctx: TaskServiceContext
): Promise<{ open: number; total: number; byStatus: StatusCount[] }> {
	const byStatus = await countTasksByStatus(ctx);
	return {
		open: byStatus.filter(entry => !entry.terminal).reduce((sum, entry) => sum + entry.count, 0),
		total: byStatus.reduce((sum, entry) => sum + entry.count, 0),
		byStatus,
	};
}

export interface SummarizeProjectsInput extends ListKnownProjectsOptions {
	/** The storage plugins the projects are opened with. Default: the built-ins. */
	registry?: TaskPluginRegistry;
	/** Told each project context after its read and before it is released (see {@link ListTasksAcrossProjectsInput}). */
	beforeDispose?: (context: TaskServiceContext) => void | Promise<void>;
}

/**
 * What every registered project holds. Nothing registered is an empty summary (the caller says what to do);
 * a project that cannot be read is listed with its reason and left out of the totals, never silently dropped.
 * Throws {@link NoReadableProjectsError} when projects are registered and none can be read (zeros would read as "no tasks"),
 * A registry that cannot be read is not an error here: it is reported in `registryProblem`.
 */
export async function summarizeProjects(options: SummarizeProjectsInput = {}): Promise<ProjectsSummary> {
	const projects: ProjectOverview[] = [];
	const merged = new Map<string, StatusCount>();
	let readableCount = 0;
	let open = 0;
	let total = 0;
	const inspected = inspectKnownProjects(options);
	for (const { known, health, context } of inspected.entries) {
		const base = {
			id: known.id,
			name: known.name,
			favorite: known.favorite,
			priority: known.priority,
			path: known.path,
			exists: health.exists,
		};
		if (context === null) {
			projects.push({ ...base, open: null, total: null, byStatus: [], error: health.error });
			continue;
		}
		// Projects are read one after the other, in importance order: the answer order and the first failure do not depend on timing.
		// The context is released as soon as its project is read, whatever the outcome.
		let figures: Awaited<ReturnType<typeof summarizeProject>>;
		try {
			figures = await summarizeProject(context);
		} catch (error) {
			// The system behind a project (a forge) can fail for a reason that is not the others' business: that project is listed
			// with the reason and the fix, left out of the totals. Any other failure is a bug or a corrupt file and stays fatal.
			if (!isRemoteFailure(error)) throw error;
			projects.push({ ...base, open: null, total: null, byStatus: [], error: describeProblem(error) });
			continue;
		} finally {
			await options.beforeDispose?.(context);
			await context.dispose?.();
		}
		projects.push({ ...base, ...figures, error: null });
		readableCount++;
		open += figures.open;
		total += figures.total;
		for (const entry of figures.byStatus) {
			const sum = merged.get(entry.status) ?? { ...entry, count: 0 };
			sum.count += entry.count;
			merged.set(entry.status, sum);
		}
	}
	throwIfNoneReadable(projects.length, readableCount, failuresOf(projects));
	return {
		projects,
		readableCount,
		open,
		total,
		byStatus: [...merged.values()],
		...(inspected.registryProblem === null ? {} : { registryProblem: inspected.registryProblem }),
	};
}

function failuresOf(projects: readonly ProjectOverview[]): ProjectFailure[] {
	return projects.flatMap(p => (p.error === null ? [] : [{ path: p.path, error: p.error }]));
}

function throwIfNoneReadable(registered: number, readable: number, failures: ProjectFailure[]): void {
	if (registered > 0 && readable === 0) throw new NoReadableProjectsError(failures);
}

/** A task and the project it belongs to. */
export interface ProjectTask extends LabelledSummary {
	/** What a person reads (`SHOP-12` with a project key, else the id): the row comes from `listTasks`, which names it. */
	taskKey: string;
	project: ReadableProject;
}

export interface ListTasksAcrossProjectsInput {
	/** Include tasks in a terminal status (hidden by default). */
	showAll?: boolean;
	/** The storage plugins the projects are opened with. Default: the built-ins. */
	registry?: TaskPluginRegistry;
	/** Default `process.env`: XDG_CONFIG_HOME locates the shared project registry, read at call time. */
	env?: NodeJS.ProcessEnv;
	/** Told each project context after its read and before it is released (the adapters take the read notices there). */
	beforeDispose?: (context: TaskServiceContext) => void | Promise<void>;
}

/** A project whose tasks were read. */
export interface ReadableProject {
	id: string;
	name: string;
	path: string;
	favorite: boolean;
	priority: ProjectPriorityLevel;
}

export interface TasksAcrossProjects {
	/** Sorted by project importance (as the projects are listed: favorites, priority, name), then project path, then creation time. */
	tasks: ProjectTask[];
	/** Projects that could be read. */
	readableCount: number;
	/** The projects that could be read, in importance order (the ones holding no task included: a filter needs them). */
	readableProjects: ReadableProject[];
	/** Projects that could not be read, with why: reported, never dropped. */
	unreadable: Array<{ id: string; name: string; path: string; error: string }>;
	/** Present only when the shared registry could not be read: why. */
	registryProblem?: string;
}

/**
 * The tasks of every registered project, each carrying its project. Nothing registered is an empty answer;
 * projects that cannot be read are reported in `unreadable`. Throws like {@link summarizeProjects} when none can be read.
 */
export async function listTasksAcrossProjects(input: ListTasksAcrossProjectsInput = {}): Promise<TasksAcrossProjects> {
	const inspected = inspectKnownProjects({ env: input.env, registry: input.registry });
	const tasks: ProjectTask[] = [];
	const unreadable: TasksAcrossProjects['unreadable'] = [];
	const readableProjects: ReadableProject[] = [];
	const registered = inspected.entries;
	for (const { known, health, context } of registered) {
		if (context === null) {
			unreadable.push({
				id: known.id,
				name: known.name,
				path: known.path,
				error: health.error ?? 'unreadable',
			});
			continue;
		}
		let listed: Awaited<ReturnType<typeof listTasks>>;
		try {
			listed = await listTasks(context, { showAll: input.showAll });
		} catch (error) {
			if (!isRemoteFailure(error)) throw error;
			unreadable.push({ id: known.id, name: known.name, path: known.path, error: describeProblem(error) });
			continue;
		} finally {
			await input.beforeDispose?.(context);
			await context.dispose?.();
		}
		const project: ReadableProject = {
			id: known.id,
			name: context.project.name,
			path: known.path,
			favorite: known.favorite,
			priority: known.priority,
		};
		readableProjects.push(project);
		for (const task of listed) tasks.push({ ...task, project });
	}
	throwIfNoneReadable(registered.length, registered.length - unreadable.length, unreadable);
	// `registered` is already in importance order; a stable sort on the project rank keeps it, then path, then creation.
	const rank = new Map(registered.map((entry, index) => [entry.known.id, index]));
	tasks.sort(
		(a, b) =>
			(rank.get(a.project.id) ?? 0) - (rank.get(b.project.id) ?? 0) ||
			compareText(a.project.path, b.project.path) ||
			compareText(a.createdAt, b.createdAt)
	);
	return {
		tasks,
		readableCount: registered.length - unreadable.length,
		readableProjects,
		unreadable,
		...(inspected.registryProblem === null ? {} : { registryProblem: inspected.registryProblem }),
	};
}

function compareText(a: string, b: string): number {
	const [left, right] = [a.toLowerCase(), b.toLowerCase()];
	return left < right ? -1 : left > right ? 1 : 0;
}
