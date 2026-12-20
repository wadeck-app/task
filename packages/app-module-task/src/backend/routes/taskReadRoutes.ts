// Read routes of tasks: lists, detail, history, hierarchy, links and trees.
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { TaskAttachmentView } from '@wadeck-app/task-core';
import {
	getFullTree,
	getTaskActivity,
	getTaskHistory,
	readTaskLinks,
	listAncestors,
	listChildren,
	listForest,
	listLabels,
	listActionable,
	listTasks,
	searchTasks,
	SEARCH_MAX_LIMIT,
	listTasksAcrossProjects,
	listTypes,
	showTask,
	showTaskWithRelations,
	describeBlockers,
	summarizeChildren,
	summarizeProject,
} from '@wadeck-app/task-service';

import { readAcrossProjects } from '../projects/acrossProjects.js';
import { allForestBody, allTasksBody } from '../views/allProjectsViews.js';
import { shortUtcTime } from '../views/display.js';
import { RequestError } from '../http/errors.js';
import { detailHref } from '../views/hrefs.js';
import { countDescendants, listMetaKeys } from '../projects/projectVocabulary.js';
import {
	allProjectsFlag,
	BLANK_ANSWER,
	booleanFlag,
	boundedIntegerQuery,
	isBlankRequest,
	optionalQueryValue,
	queryValue,
	showAllFlag,
} from '../http/request.js';
import { withRowLinks } from '../views/rowViews.js';
import { activityRowView, linkGroupSections, linkGroups, linkRowViews, statusTone } from '../views/taskPresentation.js';
import { childrenBody, forestBody, taskDetailBody, taskTreeBody, tasksListBody } from '../views/taskViews.js';
import { listQueryFromRequest, viewQueryFromRequest } from './listQuery.js';
import { taskId } from './routeKit.js';
import type { FileAnswer, RouteKit } from './routeKit.js';

/** The filters of GET /tasks/:id/activity: every row, or the status history only. */
const ACTIVITY_FILTERS = ['all', 'comments', 'history'] as const;

/** `{ name: value }`, or nothing when the value is absent (an optional property under exactOptionalPropertyTypes). */
function optionalField(name: string, value: string | undefined): Record<string, string> {
	return value === undefined ? {} : { [name]: value };
}

async function attachedFile(ctx: ReturnType<RouteKit['open']>, id: string, n: string): Promise<FileAnswer> {
	const detail = (await showTask(ctx, { id })) as { id: string; attachments?: TaskAttachmentView[] };
	const position = Number(n);
	const entry = Number.isInteger(position) && position >= 1 ? detail.attachments?.[position - 1] : undefined;
	if (entry?.path === undefined) {
		throw new RequestError(
			404,
			`task ${detail.id} has no attachment number ${n} (it has ${detail.attachments?.length ?? 0})`,
			`List them with: GET /tasks/${detail.id} (field attachments, numbered from 1 in that order) or task show ${detail.id}.`
		);
	}
	const folder = path.resolve(ctx.storage.dataDir, 'attachments', detail.id);
	const file = path.resolve(entry.path);
	if (!file.startsWith(folder + path.sep)) {
		throw new RequestError(
			500,
			`the stored path of attachment ${n} leaves the attachments folder of the task`,
			'The task file was edited by hand: restore its attachments entry (file: attachments/<id>/<n>-<name>).'
		);
	}
	let bytes: Uint8Array;
	try {
		bytes = fs.readFileSync(file);
	} catch {
		throw new RequestError(
			404,
			`the file of attachment ${n} of task ${detail.id} is missing on this machine (${entry.file})`,
			'Attach the image again with: task attach <id> <file>'
		);
	}
	return { bytes, contentType: entry.mimeType, fileName: entry.name };
}

export function registerTaskReadRoutes(kit: RouteKit): void {
	const { route, open } = kit;

	route('GET', '/tasks', async req => {
		if (isBlankRequest(req.query)) return BLANK_ANSWER;
		const showAll = showAllFlag(req.query);
		if (allProjectsFlag(req.query, 'the tasks')) {
			// A filter names the priorities of ONE project's config: it cannot narrow the lists of all of them.
			listQueryFromRequest(req.query, 'allProjects');
			return { status: 200, body: allTasksBody(await listTasksAcrossProjects({ showAll }), showAll) };
		}
		const ctx = open(req);
		const parent = optionalQueryValue(req.query, 'parent');
		const query = listQueryFromRequest(req.query);
		const { view, worker } = viewQueryFromRequest(req.query);
		if (view !== undefined) {
			// The view decides which tasks are listed: a filter that would pick them differently is refused, never ignored.
			const clash = [
				['assignee', query.assignee !== undefined],
				['unassigned', query.unassigned === true],
				['available', query.available === true],
				['showAll', showAll],
				['parent', parent !== undefined],
			].find(([, present]) => present);
			if (clash !== undefined) {
				throw new RequestError(
					400,
					`${view} and ${String(clash[0])} cannot be combined`,
					`The ${view} view already decides which tasks are listed (priority and order still apply).`
				);
			}
		}
		return {
			status: 200,
			body: tasksListBody(ctx.project, {
				showAll,
				parent,
				config: ctx.config,
				tasks:
					view === undefined
						? await listTasks(ctx, { showAll, parent, ...query })
						: await listActionable(ctx, {
								...(view === 'open' ? { open: true } : {}),
								...(worker === undefined ? {} : { worker }),
								...(query.priorities === undefined ? {} : { priorities: query.priorities }),
								...(query.order === undefined ? {} : { order: query.order }),
							}),
				openTasks: await listTasks(ctx, {}),
			}),
		};
	});

	// A picker's search (parent, links): the index only, never a task file. Registered before `/tasks/:id`, which would take
	// "search" for an id. `limit` above the maximum is refused (a picker never needs more; no silent clamping).
	route('GET', '/tasks/search', async req => {
		const ctx = open(req);
		const limit = boundedIntegerQuery(req.query, 'limit', SEARCH_MAX_LIMIT);
		const exclude = (queryValue(req.query, 'exclude') ?? '')
			.split(',')
			.map(id => id.trim())
			.filter(id => id !== '');
		const hits = await searchTasks(ctx, {
			q: queryValue(req.query, 'q') ?? '',
			...(limit === undefined ? {} : { limit }),
			exclude,
			...optionalField('excludeDescendantsOf', optionalQueryValue(req.query, 'excludeDescendantsOf')),
		});
		return {
			status: 200,
			body: hits.map(hit => ({
				id: hit.id,
				headline: hit.headline,
				status: hit.status,
				statusText: hit.status,
				tone: statusTone(ctx.config, hit.status),
				href: detailHref(ctx.project, hit.id),
			})),
		};
	});

	// The labels in use in the project with their count (the suggestions of a label picker).
	route('GET', '/labels', async req => ({ status: 200, body: await listLabels(open(req)) }));

	// The metadata keys in use in the project (the suggestions of the key field), read when the field is opened.
	route('GET', '/meta-keys', async req => ({ status: 200, body: await listMetaKeys(open(req)) }));

	// The bytes of the n-th attachment of a local task (1 = the first of `attachments` of the detail). The path is rebuilt from the
	// stored entry and must stay inside the project's attachments folder; a task without that attachment is a 404 with the fix.
	kit.file('/tasks/:id/attachments/:n', req => attachedFile(open(req), taskId(req), req.params?.['n'] ?? ''));

	route('GET', '/tasks/:id', async req => {
		if (isBlankRequest(req.query)) return BLANK_ANSWER;
		const ctx = open(req);
		const { detail, warnings } = await showTaskWithRelations(ctx, { id: taskId(req) });
		// The full id of the resolved task (the request may hold a prefix).
		const id = detail['id'] as string;
		// A link to a vanished task is a warning with its fix, not a failure: the task must stay reachable to be repaired.
		const linkReport = await readTaskLinks(ctx, { id });
		return {
			status: 200,
			body: taskDetailBody(ctx, {
				detail,
				warnings: [...warnings, ...linkReport.warnings],
				links: linkReport.links,
				danglingLinks: linkReport.dangling,
				types: listTypes(ctx),
				// A dangling parent has no chain to show (its warning says so): the store would list a hole.
				ancestors:
					detail['parent'] === null && detail['parentId'] !== undefined
						? []
						: await listAncestors(ctx, { id }),
				childrenSummary: await summarizeChildren(ctx, { id }),
				blockers: await describeBlockers(ctx, { id }),
				descendantCount: await countDescendants(ctx, id),
				activity: (await getTaskActivity(ctx, { id })).rows,
			}),
		};
	});

	route('GET', '/tasks/:id/history', async req => {
		if (isBlankRequest(req.query)) return BLANK_ANSWER;
		const history = await getTaskHistory(open(req), { id: taskId(req) });
		const rows = history.history.map(entry => ({ ...entry, time: shortUtcTime(entry.timestamp) }));
		return { status: 200, body: { ...history, rows } };
	});

	// The whole activity of a task, newest first: status moves and every recorded change. `?filter=history` keeps the status
	// rows (what /history lists); the counts are those of the whole feed. A read: it emits no event.
	route('GET', '/tasks/:id/activity', async req => {
		if (isBlankRequest(req.query)) return BLANK_ANSWER;
		const filter = optionalQueryValue(req.query, 'filter') ?? 'all';
		if (!(ACTIVITY_FILTERS as readonly string[]).includes(filter)) {
			throw new RequestError(
				400,
				`filter must be one of: ${ACTIVITY_FILTERS.join(', ')} (got "${filter}")`,
				`Use ?filter=all for every change, ?filter=comments for the comments only or ?filter=history for the status changes only.`
			);
		}
		const { id, rows } = await getTaskActivity(open(req), { id: taskId(req) });
		const kept = filter === 'all' ? rows : rows.filter(row => row.source === filter);
		return {
			status: 200,
			body: {
				id,
				filters: ACTIVITY_FILTERS,
				filter,
				counts: {
					all: rows.length,
					comments: rows.filter(row => row.source === 'comments').length,
					history: rows.filter(row => row.source === 'history').length,
				},
				rows: kept.map(activityRowView),
			},
		};
	});

	route('GET', '/tasks/:id/children', async req => {
		const ctx = open(req);
		const recursive = booleanFlag(req.query, 'recursive', 'Use ?recursive=true for the whole subtree.');
		const found = await listChildren(ctx, { id: taskId(req), recursive });
		return { status: 200, body: childrenBody(ctx.project, found, recursive) };
	});

	route('GET', '/tasks/:id/ancestors', async req => {
		const ctx = open(req);
		const ancestors = await listAncestors(ctx, { id: taskId(req) });
		return { status: 200, body: { project: ctx.project, ancestors: withRowLinks(ctx.project, ancestors) } };
	});

	route('GET', '/tasks/:id/links', async req => {
		if (isBlankRequest(req.query)) return BLANK_ANSWER;
		const ctx = open(req);
		const { links, dangling, warnings } = await readTaskLinks(ctx, { id: taskId(req) });
		// The full id of the resolved task (the request may hold a prefix).
		const resolvedId = (await showTask(ctx, { id: taskId(req) }))['id'] as string;
		const holder = { taskId: resolvedId, dangling };
		// A dangling link counts: the group shows it (missing, removable), so the page must not say "No links".
		const hasLinks = dangling.length > 0 || Object.values(links).some(tasks => tasks.length > 0);
		const groups = linkGroups(ctx.project, ctx.config, links, holder);
		return {
			status: 200,
			body: {
				project: ctx.project,
				id: resolvedId,
				links,
				dangling,
				warnings,
				hasLinks,
				noLinks: !hasLinks,
				rows: linkRowViews(ctx.project, ctx.config, links, holder),
				groups,
				// What the page renders: one Section per group (a view cannot loop; see dslNodes.ts).
				groupSections: linkGroupSections(groups),
			},
		};
	});

	route('GET', '/tree', async req => {
		if (isBlankRequest(req.query)) return BLANK_ANSWER;
		if (allProjectsFlag(req.query, 'the trees')) {
			// A task id or a parent names one project: it cannot narrow the forest of all of them.
			for (const name of ['id', 'parent']) {
				if (optionalQueryValue(req.query, name) !== undefined) {
					throw new RequestError(
						400,
						`allProjects and ${name} cannot be combined`,
						`A task ${name} belongs to one project: use ?project=<id|name|alias>&${name}=<task id>.`
					);
				}
			}
			const showAll = showAllFlag(req.query);
			const found = await readAcrossProjects(async ctx => ({
				forest: await listForest(ctx, { showAll }),
				terminalStatuses: ctx.config.terminalStatuses,
				negativeStatuses: ctx.config.negativeStatuses,
				figures: await summarizeProject(ctx),
			}));
			return { status: 200, body: allForestBody(found, showAll) };
		}
		const ctx = open(req);
		const rootOf = optionalQueryValue(req.query, 'id');
		if (rootOf !== undefined) {
			// The single tree containing the task, its node flagged `selected`.
			return { status: 200, body: taskTreeBody(ctx.project, await getFullTree(ctx, { id: rootOf })) };
		}
		const showAll = showAllFlag(req.query);
		const parent = optionalQueryValue(req.query, 'parent');
		return {
			status: 200,
			body: forestBody(ctx.project, { showAll, parent, forest: await listForest(ctx, { showAll, parent }) }),
		};
	});
}
