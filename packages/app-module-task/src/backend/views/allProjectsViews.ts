// View models of the all-projects views (dashboard widget, Tasks page without ?project) over the task-service overview.
import type { ProjectOverview, TasksAcrossProjects } from '@wadeck-app/task-service';

import { shortTitle, shortUtcTime } from './display.js';
import { leaseView } from './taskFieldViews.js';
import type { AcrossProjects } from '../projects/acrossProjects.js';
import { buildTreeProjects, countForest, unreadableSummary } from '../projects/treeProjects.js';
import type { TreeProjectReadable } from '../projects/treeProjects.js';
import { allProjectsPageHref, allProjectsTasksHref, detailHref, encodedProject, tasksPageHref } from './hrefs.js';

const NO_TYPE_TEXT = '(none configured: any text is accepted)';

function plural(count: number, noun: string): string {
	return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** A project an all-projects view could not read. */
export interface SkippedProject {
	path: string;
	error: string;
}

/** One display line for the projects an all-projects view left out; null when there is none. */
export function skippedWarning(skipped: readonly SkippedProject[], verb: 'counted' | 'listed'): string | null {
	if (skipped.length === 0) return null;
	const details = skipped.map(entry => `${entry.path} (${entry.error})`).join('; ');
	return `${plural(skipped.length, 'project')} not ${verb}: ${details}. Each reason names its fix.`;
}

/** Longest cause shown in the one-line summary; the full reason stays in the details. */
const SUMMARY_CAUSE_MAX = 80;

/** The first clause of an error (up to the first parenthesis, sentence end or line break), cut at a word when still too long. */
function firstClause(error: string): string {
	// A project id in front of the message is noise in a one-line summary (the details keep it).
	const clause = (error.split(/ \(|\. |\r?\n/)[0] ?? error).replace(/^[0-9a-f]{8}-[0-9a-f-]{27}\s+/i, '').trim();
	if (clause.length <= SUMMARY_CAUSE_MAX) return clause;
	const cut = clause.slice(0, SUMMARY_CAUSE_MAX - 3);
	return `${cut.slice(0, cut.lastIndexOf(' ') > 20 ? cut.lastIndexOf(' ') : cut.length)}...`;
}

/** Last folder of a path, either separator: the name a person recognises. */
function folderName(path: string): string {
	const parts = path.split(/[\\/]/).filter(part => part !== '');
	return parts[parts.length - 1] ?? path;
}

/** One short line for a banner: which projects were left out and the first clause of why; null when there is none. */
export function skippedSummary(skipped: readonly SkippedProject[], verb: 'counted' | 'listed'): string | null {
	if (skipped.length === 0) return null;
	const shown = skipped.slice(0, 2).map(entry => `${folderName(entry.path)} (${firstClause(entry.error)})`);
	const more = skipped.length > 2 ? ` and ${skipped.length - 2} more` : '';
	return `${plural(skipped.length, 'project')} not ${verb}: ${shown.join(', ')}${more}.`;
}

/** The full reasons, one block per project (path, then the whole error with its fix), for a copyable details block; null when there is none. */
export function skippedDetails(skipped: readonly SkippedProject[]): string | null {
	if (skipped.length === 0) return null;
	return skipped.map(entry => `${entry.path}\n${entry.error}`).join('\n\n');
}

/** The projects an overview could not read, as the `skipped` list of the answers. */
export function skippedOf(projects: readonly ProjectOverview[]): SkippedProject[] {
	return projects.flatMap(p => (p.error === null ? [] : [{ path: p.path, error: p.error }]));
}

/** Three or four words on why a project cannot be read: the narrow widget has no room for the full reason. */
function shortProblem(project: ProjectOverview): string {
	if (!project.exists) return 'missing';
	return 'invalid config';
}

/**
 * Characters of the project column of the widget. The shell caps a truncated cell at 320px (not at its tile), so a long name
 * would push the figure columns out of a 3-cell tile (about 300px of table): the route cuts the text itself.
 */
export const WIDGET_LABEL_MAX = 24;

/** The text cut to `max` characters, ending with an ellipsis when it was longer. */
function clamp(text: string, max: number): string {
	return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 3))}...`;
}

/** What the project table of the widget shows: figures and link for a readable project, the reason for the others. */
export function projectRows(projects: readonly ProjectOverview[]) {
	return projects.map(p => {
		// The gist of an unreadable project stays visible: the name gives way, never the reason.
		const suffix = p.error === null ? '' : ` (${shortProblem(p)})`;
		return {
			name: p.name,
			// The widget table has no room for a Problem column: the reason's gist sits next to the (cut) name, the full one is in `problem`.
			label: `${clamp(p.name, WIDGET_LABEL_MAX - suffix.length)}${suffix}`,
			// Tooltip of the cell: the whole name, and for an unreadable project the whole reason with its fix.
			labelTitle: p.error === null ? p.name : `${p.name}: ${p.error}`,
			path: p.path,
			// A project that cannot be read has no figures: a dash, never a 0 that reads as "empty".
			openText: p.open === null ? '-' : String(p.open),
			totalText: p.total === null ? '-' : String(p.total),
			problem: p.error ?? '',
			href: p.error === null ? tasksPageHref(p) : null,
		};
	});
}

/** "3 open tasks", or "3 tasks (closed ones included)" when the closed ones are listed. */
function taskCount(count: number, showAll: boolean): string {
	return showAll ? `${plural(count, 'task')} (closed ones included)` : plural(count, 'open task');
}

/** The fields every all-projects answer carries about the projects it could not read. */
function skippedFields(skipped: readonly SkippedProject[]) {
	return {
		skipped,
		skippedCount: skipped.length,
		warning: skippedWarning(skipped, 'listed'),
		warningSummary: skippedSummary(skipped, 'listed'),
		warningDetails: skippedDetails(skipped),
	};
}

/** The Tasks page without ?project: every project's tasks in one list, rows linking to the task with its project. */
export function allTasksBody(found: TasksAcrossProjects, showAll: boolean) {
	const unreadable = found.unreadable.map(({ path, error }) => ({ path, error }));
	const now = new Date();
	return {
		scope: 'all',
		projectCount: found.readableCount,
		scopeText: `All projects: ${plural(found.readableCount, 'project')}, ${taskCount(found.tasks.length, showAll)}.`,
		showAllToggle: showAll
			? { label: 'Hide closed tasks', href: allProjectsTasksHref(false) }
			: { label: 'Show closed tasks', href: allProjectsTasksHref(true) },
		...skippedFields(unreadable),
		// Every readable project in importance order with its row count, so a filter can offer one that has no row.
		projects: found.readableProjects.map(project => ({
			id: project.id,
			name: project.name,
			favorite: project.favorite,
			priority: project.priority,
			count: found.tasks.filter(task => task.project.id === project.id).length,
		})),
		tasks: found.tasks.map(task => ({
			...task,
			assignee: task.assignee ?? '',
			leaseText: leaseView(task, now).leaseText ?? '',
			// The registry id: what a project filter keys on (a name can change, the id cannot).
			projectId: task.project.id,
			projectName: task.project.name,
			projectPath: task.project.path,
			// A server without these fields (older) is read by the page as not favorite, normal.
			projectFavorite: task.project.favorite,
			projectPriority: task.project.priority,
			titleText: shortTitle(task.title),
			created: shortUtcTime(task.createdAt),
			updated: task.updatedAt === undefined ? '' : shortUtcTime(task.updatedAt),
			href: detailHref(task.project, task.id),
		})),
	};
}

/**
 * The Tree page without ?project: `projects`, one entry per registered project (figures, capped rows, link to its own
 * tree; an unreadable one with its reason and fix) that `task:ProjectAccordion` folds and filters in the browser.
 * `warning` is ONE line naming the unreadable projects: their reasons (paths, YAML errors) sit on their own lines of the
 * list, never above it.
 */
export function allForestBody(found: AcrossProjects<TreeProjectReadable['value']>, showAll: boolean) {
	let taskTotal = 0;
	let closedKept = 0;
	for (const { value } of found.entries) {
		const counts = countForest(value.forest, value.terminalStatuses);
		taskTotal += counts.tasks;
		// Without showAll, a closed task in the forest is a parent kept above an open one: it is not an open task.
		if (!showAll) closedKept += counts.closed;
	}
	return {
		scope: 'all',
		projectCount: found.entries.length,
		scopeText: `All projects: ${plural(found.entries.length, 'project')}, ${taskCount(taskTotal - closedKept, showAll)}${closedKept === 0 ? '' : `, plus ${plural(closedKept, 'closed parent')} kept for context`}.`,
		showAllToggle: showAll
			? { label: 'Hide closed tasks', href: allProjectsPageHref('tree') }
			: { label: 'Show closed tasks', href: allProjectsPageHref('tree', true) },
		...skippedFields(found.unreadable),
		warning: unreadableSummary(found.unreadableProjects),
		projects: buildTreeProjects(found),
	};
}

/** The Types page without ?project: one row per type with its project, a row saying so for a project without any. */
export function allTypesBody(found: AcrossProjects<string[]>) {
	const typeTotal = found.entries.reduce((sum, entry) => sum + entry.value.length, 0);
	return {
		scope: 'all',
		projectCount: found.entries.length,
		// The Remove sentence only when a row has the button.
		scopeText: `All projects: ${plural(found.entries.length, 'project')}, ${plural(typeTotal, 'type')} configured${typeTotal === 0 ? ': any text is accepted as a type. Add one below to limit the choice.' : '. Remove on a row deletes that type from its project.'}`,
		...skippedFields(found.unreadable),
		// A removable row carries what the remove action needs: the shell fills {name} and {projectParam} of the action URL
		// from the row, and the confirm text says what the next click does. The "none configured" row removes nothing.
		rows: found.entries.flatMap(({ project, value }) =>
			(value.length > 0 ? value : [NO_TYPE_TEXT]).map(typeText => {
				const canRemove = value.length > 0;
				return {
					projectName: project.name,
					projectPath: project.path,
					typeText,
					projectParam: encodedProject(project),
					name: canRemove ? typeText : '',
					canRemove,
					confirmText: canRemove ? `Remove the type "${typeText}" from the project ${project.name}?` : '',
					confirmLabel: canRemove ? `Remove "${typeText}" from ${project.name}` : '',
				};
			})
		),
		// Adding names its project in the form: only the ones that can be written to, none preselected.
		projectOptions: found.entries.map(({ project }) => ({
			value: encodedProject(project),
			label: project.name,
		})),
		// No `remove` form here: a type is removed from its row. Declared, so that a view may name it.
		forms: { add: { projectParam: '', name: '' } } as {
			add: { projectParam: string; name: string };
			remove?: never;
		},
	};
}
