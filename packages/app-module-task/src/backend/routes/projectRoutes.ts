// GET /projects and GET /summary: which projects the module knows and how many tasks they hold.
import {
	describeError,
	listKnownProjects,
	resolveProjectReference,
	summarizeProject,
	summarizeProjects,
} from '@wadeck-app/task-service';
import type { ProjectOverview, ProjectsSummary } from '@wadeck-app/task-service';

import { projectRows, skippedOf, skippedWarning } from '../views/allProjectsViews.js';
import { RequestError } from '../http/errors.js';
import { BLANK_SCOPE, globalScope, projectText, selectedParams, selectedQuery } from '../views/hrefs.js';
import { readLastProject } from '../projects/lastProject.js';
import {
	IMPORTANCE_NOTE,
	attentionText,
	importanceCommands,
	listRows,
	openLinks,
	registryProblemText,
} from '../projects/projectManagement.js';
import { NO_PROJECT_HINT, openProject, readProjects } from '../projects/projects.js';
import type { ProjectListing } from '../projects/projects.js';
import { apiRef } from '../projects/projectRef.js';
import { optionalQueryValue, queryValue } from '../http/request.js';
import type { RouteRequest } from '../http/request.js';
import type { ViewAnswer } from '../http/viewAnswer.js';
import type { RouteKit } from './routeKit.js';

/** The `?showAll` filter, passed on to the global list (the only filter it has). */
function globalQuery(query: RouteRequest['query']): string {
	const showAll = optionalQueryValue(query, 'showAll');
	return showAll === undefined ? 'allProjects=true' : `allProjects=true&showAll=${encodeURIComponent(showAll)}`;
}

/** The figures the widget shows, from the overview of the registered projects (or of the one asked for). */
function summaryBody(scope: 'all' | 'project', summary: ProjectsSummary) {
	const skipped = skippedOf(summary.projects);
	const noProjects = summary.projects.length === 0;
	return {
		scope,
		// Nothing registered: the views show this text (with the exact next step), not an error nor empty figures.
		noProjects,
		noProjectsText: noProjects ? `No project is registered with the task app-module. ${NO_PROJECT_HINT}` : null,
		projectCount: summary.readableCount,
		open: summary.open,
		total: summary.total,
		byStatus: summary.byStatus,
		skipped,
		skippedCount: skipped.length,
		warning: skippedWarning(skipped, 'counted'),
		// The widget is narrow and its badge does not wrap: the detail is in the project table and on the Projects page.
		skippedText:
			skipped.length === 0
				? null
				: `${skipped.length} ${skipped.length === 1 ? 'project' : 'projects'} not counted (see the table).`,
		// What the status table shows: closed statuses are told apart from the open ones counted above.
		rows: summary.byStatus.map(entry => ({
			statusText: entry.terminal ? `${entry.status} (closed)` : entry.status,
			count: entry.count,
		})),
		// One row per registered project: figures and link, or the reason it is not counted.
		projectRows: projectRows(summary.projects),
		// A shared registry that cannot be read: no project is listed, and this says why.
		registryProblem: registryProblemText(summary.registryProblem ?? null),
	};
}

/** Why the selected project cannot be shown: the reason already carries its fix (file to repair, project CLI command). */
function problemText(project: ProjectListing): string {
	const cause = project.error?.endsWith('.') ? project.error : `${project.error}.`;
	return `${cause} Fix the cause above, then reload.`;
}

async function projectsAnswer(kit: RouteKit, req: RouteRequest) {
	const { projects, registryProblem } = await readProjects();
	// What a page address or a query names (the views pass `$route.project`): an id, an id prefix, a name or an alias, which
	// the shared registry resolves (a folder or a slug is none). Why it did not resolve is said on the page.
	const requested = optionalQueryValue(req.query, 'project');
	let requestedProject: ProjectListing | undefined;
	let unresolvedReason: string | null = null;
	if (requested !== undefined) {
		try {
			const resolved = resolveProjectReference(requested);
			requestedProject = projects.find(entry => entry.id === resolved.id);
		} catch (error) {
			unresolvedReason = describeError(error).message;
		}
	}
	// The project the page is about: the one asked for (when known), else the only known one.
	const selected = requestedProject ?? (requested === undefined && projects.length === 1 ? projects[0] : undefined);
	const projectParam = selected === undefined ? '' : encodeURIComponent(apiRef(selected));
	const base = { projectParam };
	const needsSelection = projects.length > 1 && selected === undefined;
	// A ?project the registry does not know: said on the Tasks page instead of an empty page.
	const unknownProject = requested !== undefined && selected === undefined && projects.length > 0;
	// A selected project that cannot be read: the views show why instead of requesting tasks that would fail.
	const readable = selected !== undefined && selected.error === null;
	const projectQuery = selectedQuery(readable ? apiRef(selected) : undefined, req.query);
	const global = needsSelection && requested === undefined ? globalQuery(req.query) : '';
	// A source asked for nothing keeps the answer of the previous scope in the shell: it asks for this empty answer instead.
	const projectOrBlank = projectQuery === '' ? 'blank=true' : projectQuery;
	// The same scopes as parameters, for the typed sources (they encode each value; a pre-built query string would be encoded whole).
	const projectParams = readable ? selectedParams(apiRef(selected), req.query) : BLANK_SCOPE;
	const scopeParams =
		projectQuery !== ''
			? projectParams
			: global !== ''
				? globalScope(optionalQueryValue(req.query, 'showAll'))
				: BLANK_SCOPE;
	const readableProjects = projects.filter(entry => entry.error === null);
	// Several projects, one of them readable: nothing to hesitate over for a creation. Never for a deletion.
	const onlyReadable = projects.length > 1 && readableProjects.length === 1 ? readableProjects[0] : undefined;
	// Otherwise the project a task was last created in, while it is still registered and readable.
	const lastUsed = readLastProject(kit.dataDir);
	const lastReadable = readableProjects.find(entry => lastUsed.id !== null && entry.id === lastUsed.id);
	const createProject = selected === undefined ? (onlyReadable ?? lastReadable) : selected;
	const taskLinks = openLinks(projects);
	const selectedProblem = selected === undefined || selected.error === null ? null : problemText(selected);
	return {
		status: 200,
		body: {
			projects,
			// The Projects page is a read-only list: the table rows (id, name, folder, open count, problem with its fix),
			// links to the tasks of the readable projects, the banner. Projects are managed with the project CLI.
			projectRows: listRows(projects),
			openLinks: taskLinks,
			hasOpenLinks: taskLinks.length > 0,
			attentionText: attentionText(projects),
			// Favorites and priority order every list of projects; they are edited elsewhere.
			importanceNote: IMPORTANCE_NOTE,
			importanceCommands: importanceCommands(projects),
			// Nothing registered: the views show this text (with the exact next step) instead of staying blank.
			noProjects: projects.length === 0,
			noProjectsText:
				projects.length === 0 ? `No project is registered with the task app-module. ${NO_PROJECT_HINT}` : null,
			multiple: projects.length > 1,
			// Several projects and none chosen: the views ask for a choice instead of showing nothing.
			needsSelection,
			// The Tasks page across all projects: its source query while several projects exist and none is asked for.
			globalQuery: global,
			// What the Tasks, Tree and Types pages ask their one source: the project, else the global scope, else an empty answer.
			// One source for every scope, so the page never keeps the answer of the previous one (also when the project is unknown).
			scopeQuery: projectQuery !== '' ? projectQuery : global !== '' ? global : 'blank=true',
			// What the pages that always work on one project ask (the New task page): the project, else an empty answer.
			projectQuery: projectOrBlank,
			// The two queries above as objects (keys project, showAll, parent, id, allProjects, blank; '' = absent): what the typed sources take.
			scope: scopeParams,
			projectScope: projectParams,
			selectedText: selected === undefined ? null : projectText(selected),
			unknownProjectText: unknownProject
				? `Project "${requested}" is not registered with the task app-module${unresolvedReason === null ? '' : ` (${unresolvedReason})`}. Pick a registered project on the Projects page, or register it with \`project add <dir>\`.`
				: null,
			// A shared registry that could not be read: no project is listed, and this says why.
			registryProblem: registryProblemText(registryProblem),
			selectedParam: projectParam,
			selectedProblem,
			// The remembered project cannot be read (corrupt file...): said on the New task page, not ignored.
			lastProjectProblem: lastUsed.problem,
			// Only the projects that can be read: picking another one could only fail.
			projectOptions: readableProjects.map(entry => ({
				value: encodeURIComponent(apiRef(entry)),
				label: entry.name,
			})),
			// No project, or a selected one that cannot be read: no form either (its submit could only fail); the views gate their forms on it.
			forms:
				projects.length === 0 || selectedProblem !== null
					? null
					: {
							create: {
								projectParam:
									createProject === undefined ? '' : encodeURIComponent(apiRef(createProject)),
								title: '',
								description: '',
								parent: '',
							},
							// `?ids=` of the delete page address (a task page links there): not retyped.
							delete: {
								...base,
								ids: optionalQueryValue(req.query, 'ids') ?? '',
								filter: '',
								all: false,
								cascade: false,
							},
						},
		},
	};
}

export type ProjectsResponse = ViewAnswer<Awaited<ReturnType<typeof projectsAnswer>>['body']>;

export type SummaryResponse = ViewAnswer<ReturnType<typeof summaryBody>>;

export function registerProjectRoutes(kit: RouteKit): void {
	kit.route('GET', '/projects', req => projectsAnswer(kit, req));

	kit.route('GET', '/summary', async req => {
		const requested = queryValue(req.query, 'project');
		if (requested === undefined) {
			// Every registered project (nothing registered is an empty summary; none readable throws with the reasons).
			return { status: 200, body: summaryBody('all', await summarizeProjects()) };
		}
		// Naming a project explicitly must fail loudly: an unreadable one is an error, not a skipped entry.
		const ctx = openProject(requested);
		const figures = await summarizeProject(ctx);
		const known = listKnownProjects().projects.find(entry => entry.id === ctx.project.id);
		if (known === undefined) {
			throw new RequestError(
				500,
				`project ${ctx.project.name} (${ctx.project.id}) was opened but is not in the registry listing`,
				'The registry changed during the request: retry.'
			);
		}
		const overview: ProjectOverview = {
			id: ctx.project.id,
			name: ctx.project.name,
			favorite: known.favorite,
			priority: known.priority,
			path: ctx.project.path,
			exists: true,
			...figures,
			error: null,
		};
		return {
			status: 200,
			body: summaryBody('project', {
				projects: [overview],
				readableCount: 1,
				open: figures.open,
				total: figures.total,
				byStatus: figures.byStatus,
			}),
		};
	});
}
