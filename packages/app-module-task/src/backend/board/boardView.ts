// The Kanban board of one project (GET /tasks/board): the columns of the config, the cards of the list, a version that tells
// whether the board changed. Built from ONE read of the list (the index for the local storage): no task file is read.
import { createHash } from 'node:crypto';

import { listStatuses, listTasks, unmappedStatuses } from '@wadeck-app/task-service';
import type { Keyed, StatusInfo } from '@wadeck-app/task-service';
import type { BoardColumnSort, TaskSummary } from '@wadeck-app/task-core';

import { shortTitle } from '../views/display.js';
import { detailHref, tasksPageHref } from '../views/hrefs.js';
import type { OpenedProject } from '../projects/projects.js';
import { effectivePriority, leaseView } from '../views/taskFieldViews.js';
import { statusTone } from '../views/taskPresentation.js';
import type { Tone } from '../views/taskPresentation.js';

/** A task of the list as the board sees it: with `taskKey`, the name a card shows. */
type BoardTask = Keyed<TaskSummary>;

type BoardColumnConfig = NonNullable<OpenedProject['config']['board']>['columns'][number];

/** The most cards one column shows; the others are counted in `hiddenCount` and listed on the Tasks page. */
export const BOARD_COLUMN_CAP = 100;

/** The ids named by the warning of statuses the config does not list. */
const WARNING_IDS_MAX = 5;

export interface BoardCard {
	id: string;
	/** What the card shows as the name of the task: `SHOP-12` with a project key, else the id. */
	taskKey: string;
	headline: string;
	href: string;
	/** The effective priority (the stored one, else the project default). */
	priority: string;
	/** The effective priority (`medium`), whether it is stored or the project default. */
	priorityText: string;
	/** The person responsible; absent when nobody is. */
	assignee?: string;
	/** Until when the assignee holds the task, or when that ran out; absent without a lease. */
	leaseText?: string;
	/** The status of the task: the card sits in the column that lists it, and a drop area of that status moves it here. */
	status: string;
	/** The tone of the status. */
	tone: Tone;
	createdAt: string;
	/** When the task entered its current status (the index); absent when the backend cannot tell. */
	statusSince?: string;
	/** The parent task (the index); absent for a root task. */
	parentId?: string;
	/** The group the card belongs to in a column whose sort forms groups (status, priority, assignee, type); absent otherwise. */
	group?: string;
}

/** One status a column holds. */
export interface BoardColumnStatus {
	name: string;
	tone: Tone;
	terminal: boolean;
	outcome?: 'positive' | 'negative';
	/** The tasks in this status, the hidden ones included. */
	count: number;
}

export interface BoardColumn {
	/** Identifies the column: its name. */
	key: string;
	name: string;
	/** What the header shows (the name). */
	label: string;
	/** True for the column of the statuses no column lists (not stored in the config). */
	implicit?: true;
	/** The tone of the status of a single-status column; neutral for a group. */
	tone: Tone;
	/** Every status of the column is terminal. */
	terminal: boolean;
	/** A single-status terminal column only. */
	outcome?: 'positive' | 'negative';
	/** The statuses the column holds, in the order of the column: each one is a drop area. */
	statuses: BoardColumnStatus[];
	/** How the cards are ordered; absent = the usual order (status, then priority and age) with no group. */
	sort?: BoardColumnSort;
	/** The tasks in this status, the hidden ones included. */
	count: number;
	hiddenCount: number;
	cards: BoardCard[];
}

/** Every task of the project, closed ones too, as the backend lists them: ONE read, summaries with the STORED priority. */
export async function listBoardTasks(ctx: OpenedProject): Promise<Array<BoardTask>> {
	// A backend that has to find out where the priority is kept (github) does it now, so the list that follows carries it
	// (the dispatch reads of task-service do the same); absent on local and gitlab.
	await ctx.store.prepare?.({ priority: true });
	return listTasks(ctx, { showAll: true });
}

/**
 * The order of an open column: the highest priority first (the index in the project's `priorities`, one outside the list last),
 * then the older task, then the id. The rule of the `priority-then-oldest` ordering of task-service (not exported by it), applied
 * here to the summaries because the board also needs to know whether the priority is stored or the default.
 */
function priorityThenOldest(ctx: OpenedProject): (a: BoardTask, b: BoardTask) => number {
	const rank = (task: BoardTask): number => {
		const index = ctx.config.priorities.indexOf(effectivePriority(ctx.config, task));
		return index === -1 ? ctx.config.priorities.length : index;
	};
	return (a, b) => rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

/**
 * A short stable text that changes if and only if what the board shows changes: the id, status, title, priority, assignee, lease,
 * parent, time in status and type of every task (labels, comments and other details are not on a card), the statuses, the board
 * and the types of the config. The same text whichever
 * backend or process computes it.
 */
export function boardVersion(ctx: OpenedProject, tasks: ReadonlyArray<BoardTask>): string {
	// A lease that runs out changes the board although no task was written.
	const now = new Date();
	const lines = [...tasks]
		.sort((a, b) => a.id.localeCompare(b.id))
		.map(task =>
			JSON.stringify([
				task.id,
				task.taskKey,
				task.status,
				task.title,
				effectivePriority(ctx.config, task),
				task.assignee ?? '',
				task.claimUntil ?? '',
				leaseView(task, now).leaseExpired ?? '',
				task.parentId ?? '',
				task.statusSince ?? '',
				task.type ?? '',
			])
		);
	// The columns are part of the board: a status added to or removed from the config changes the version too.
	// The order of the config types too: it orders the groups of a column sorted by type.
	const columns = JSON.stringify([listStatuses(ctx), ctx.config.board ?? null, ctx.config.types]);
	return createHash('sha256')
		.update([columns, ...lines].join('\n'))
		.digest('hex')
		.slice(0, 16);
}

function cardOf(ctx: OpenedProject, task: BoardTask): BoardCard {
	const priority = effectivePriority(ctx.config, task);
	const leaseText = leaseView(task, new Date()).leaseEndText;
	return {
		id: task.id,
		taskKey: task.taskKey,
		headline: shortTitle(task.title),
		href: detailHref(ctx.project, task.id),
		priority,
		// The project default is not spelled out on a card: the chip reads just "medium".
		priorityText: priority,
		...(task.assignee === undefined ? {} : { assignee: task.assignee }),
		...(leaseText === undefined ? {} : { leaseText }),
		status: task.status,
		tone: statusTone(ctx.config, task.status),
		createdAt: task.createdAt,
		...(task.statusSince === undefined ? {} : { statusSince: task.statusSince }),
		...(task.parentId === undefined ? {} : { parentId: task.parentId }),
	};
}

/** A closed column shows the latest first (a long history would otherwise show the oldest hundred); id breaks ties. */
function newestFirst(a: BoardTask, b: BoardTask): number {
	return b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
}

/** One muted line when tasks are in a status that no column lists (they are hidden on purpose); null when nothing is hidden. */
function hiddenNote(ctx: OpenedProject, tasks: readonly BoardTask[]): string | null {
	if (ctx.config.board === undefined) return null;
	const unmapped = new Set(unmappedStatuses(ctx.config));
	const counts = new Map<string, number>();
	for (const task of tasks) {
		if (unmapped.has(task.status)) counts.set(task.status, (counts.get(task.status) ?? 0) + 1);
	}
	const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
	if (total === 0) return null;
	const named = [...counts.entries()].map(([status, count]) => `${status} (${count})`).join(', ');
	return `${total} task${total === 1 ? ' is' : 's are'} in a status with no column and ${total === 1 ? 'is' : 'are'} not shown: ${named}. Add the status to a column in Configure columns to show it.`;
}

const HOUR_MS = 3_600_000;
/** The windows of `board.finishedFor`: milliseconds, and the words the note uses. */
const FINISHED_WINDOWS: Record<string, { ms: number; words: string }> = {
	'1h': { ms: HOUR_MS, words: '1 hour' },
	'4h': { ms: 4 * HOUR_MS, words: '4 hours' },
	'8h': { ms: 8 * HOUR_MS, words: '8 hours' },
	'1d': { ms: 24 * HOUR_MS, words: '1 day' },
	'2d': { ms: 48 * HOUR_MS, words: '2 days' },
	'7d': { ms: 168 * HOUR_MS, words: '7 days' },
	'14d': { ms: 336 * HOUR_MS, words: '14 days' },
};

/**
 * Applies `board.finishedFor`: a task in a TERMINAL status that entered it longer ago than the window is left out. The date is
 * `statusSince` (when it entered the status), never `updatedAt`. A finished task with no known date stays shown and is counted in
 * the note, so nothing disappears without being said. Without the setting nothing is filtered and there is no note.
 */
function applyFinishedWindow(
	ctx: OpenedProject,
	statuses: readonly StatusInfo[],
	tasks: readonly BoardTask[],
	now: number
): { visible: BoardTask[]; note: string | null } {
	const setting = ctx.config.board?.finishedFor;
	const window = setting === undefined ? undefined : FINISHED_WINDOWS[setting];
	if (window === undefined) return { visible: [...tasks], note: null };
	const terminal = new Set(statuses.filter(status => status.terminal).map(status => status.name));
	let tooOld = 0;
	let undated = 0;
	const visible = tasks.filter(task => {
		if (!terminal.has(task.status)) return true;
		if (task.statusSince === undefined || Number.isNaN(Date.parse(task.statusSince))) {
			undated += 1;
			return true;
		}
		if (now - Date.parse(task.statusSince) > window.ms) {
			tooOld += 1;
			return false;
		}
		return true;
	});
	const parts: string[] = [];
	if (tooOld > 0) {
		parts.push(
			`${tooOld} finished task${tooOld === 1 ? '' : 's'} older than ${window.words} ${tooOld === 1 ? 'is' : 'are'} not shown. Change "Show finished tasks for" in Configure columns, or find ${tooOld === 1 ? 'it' : 'them'} on the Tasks page.`
		);
	}
	if (undated > 0) {
		parts.push(
			`${undated} finished task${undated === 1 ? '' : 's'} ${undated === 1 ? 'has' : 'have'} no date and ${undated === 1 ? 'is' : 'are'} shown (this storage cannot tell when ${undated === 1 ? 'it was' : 'they were'} finished).`
		);
	}
	return { visible, note: parts.length === 0 ? null : parts.join(' ') };
}

function unknownStatusWarning(unknown: ReadonlyArray<BoardTask>): string | null {
	if (unknown.length === 0) return null;
	const named = unknown
		.slice(0, WARNING_IDS_MAX)
		.map(task => `${task.taskKey} (${task.status})`)
		.join(', ');
	const more = unknown.length > WARNING_IDS_MAX ? ` and ${unknown.length - WARNING_IDS_MAX} more` : '';
	return `${unknown.length} task${unknown.length === 1 ? ' is' : 's are'} in a status that config.yml does not list, so ${unknown.length === 1 ? 'it is' : 'they are'} not on the board: ${named}${more}. Add the status to the project config.yml, or move the task with: task set-status <id> <status>.`;
}

/** What a column is made of before the tasks are put in it. */
interface ColumnSpec {
	key: string;
	name: string;
	statuses: string[];
	implicit?: true;
	sort?: BoardColumnSort;
}

/** The columns of the board: the `board` key of the config (one column per status without it). A status in no column is not shown. */
function columnSpecs(ctx: OpenedProject, statuses: readonly StatusInfo[]): ColumnSpec[] {
	const board = ctx.config.board;
	if (board === undefined) {
		return statuses.map(status => ({ key: status.name, name: status.name, statuses: [status.name] }));
	}
	const specs: ColumnSpec[] = board.columns.map(column => ({
		key: column.name,
		name: column.name,
		statuses: column.statuses,
		...(column.sort === undefined ? {} : { sort: column.sort }),
	}));
	return specs;
}

const UNASSIGNED_GROUP = 'Unassigned';
const NO_TYPE_GROUP = 'No type';

/** Earliest `statusSince` first (the longest in its status); a task with no date (an index or a forge that cannot tell) goes last. */
function longestInStatus(a: BoardTask, b: BoardTask): number {
	if (a.statusSince === undefined || b.statusSince === undefined) {
		if (a.statusSince === b.statusSince) return a.id.localeCompare(b.id);
		return a.statusSince === undefined ? 1 : -1;
	}
	return (
		a.statusSince.localeCompare(b.statusSince) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
	);
}

/** The opposite order of `longestInStatus`, except that a task with no date still goes last. */
function shortestInStatus(a: BoardTask, b: BoardTask): number {
	if (a.statusSince === undefined || b.statusSince === undefined) return longestInStatus(a, b);
	return (
		b.statusSince.localeCompare(a.statusSince) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
	);
}

/** The cards of a column in the order of its sort, each with its group when the sort forms groups (exported for the order tests). */
export function orderColumn(
	ctx: OpenedProject,
	infos: readonly StatusInfo[],
	tasks: readonly BoardTask[],
	sort: BoardColumnSort | undefined
): Array<{ task: BoardTask; group?: string }> {
	const byPriority = priorityThenOldest(ctx);
	const inStatuses = tasks.filter(task => infos.some(info => info.name === task.status));
	const plain = (list: readonly BoardTask[]): Array<{ task: BoardTask }> => list.map(task => ({ task }));
	// The usual order: the statuses in the order of the column, then each status as before (closed newest first, open by priority then age).
	const perStatus = (info: StatusInfo): BoardTask[] =>
		tasks.filter(task => task.status === info.name).sort(info.terminal ? newestFirst : byPriority);
	switch (sort) {
		case 'status':
			return infos.flatMap(info => perStatus(info).map(task => ({ task, group: info.name })));
		case 'priority':
			return [...inStatuses].sort(byPriority).map(task => ({ task, group: effectivePriority(ctx.config, task) }));
		case 'assignee':
			return [...inStatuses]
				.sort((a, b) => {
					if (a.assignee === undefined || b.assignee === undefined) {
						return a.assignee === b.assignee ? byPriority(a, b) : a.assignee === undefined ? 1 : -1;
					}
					return a.assignee.localeCompare(b.assignee, undefined, { sensitivity: 'base' }) || byPriority(a, b);
				})
				.map(task => ({ task, group: task.assignee ?? UNASSIGNED_GROUP }));
		case 'type': {
			// The order of the `types` of the config; a type the config no longer lists comes after them (A to Z), a task with no type last.
			const known = ctx.config.types;
			const rank = (task: BoardTask): number =>
				task.type === undefined
					? Number.MAX_SAFE_INTEGER
					: known.includes(task.type)
						? known.indexOf(task.type)
						: known.length;
			return [...inStatuses]
				.sort(
					(a, b) =>
						rank(a) - rank(b) ||
						(a.type ?? '').localeCompare(b.type ?? '', undefined, { sensitivity: 'base' }) ||
						byPriority(a, b)
				)
				.map(task => ({ task, group: task.type ?? NO_TYPE_GROUP }));
		}
		case 'longest':
			return plain([...inStatuses].sort(longestInStatus));
		case 'shortest':
			return plain([...inStatuses].sort(shortestInStatus));
		case 'oldest':
			return plain(
				[...inStatuses].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
			);
		case 'newest':
			return plain([...inStatuses].sort(newestFirst));
		default:
			return plain(infos.flatMap(perStatus));
	}
}

function buildColumn(
	ctx: OpenedProject,
	spec: ColumnSpec,
	statuses: readonly StatusInfo[],
	tasks: readonly BoardTask[]
): BoardColumn {
	const infos = spec.statuses
		.map(name => statuses.find(status => status.name === name))
		.filter((info): info is StatusInfo => info !== undefined);
	const ordered = orderColumn(ctx, infos, tasks, spec.sort);
	const single = infos.length === 1 ? infos[0] : undefined;
	return {
		key: spec.key,
		name: spec.name,
		label: spec.name,
		...(spec.implicit === true ? { implicit: true as const } : {}),
		tone: single === undefined ? 'neutral' : statusTone(ctx.config, single.name),
		terminal: infos.length > 0 && infos.every(info => info.terminal),
		...(single?.outcome === undefined ? {} : { outcome: single.outcome }),
		statuses: infos.map(info => ({
			name: info.name,
			tone: statusTone(ctx.config, info.name),
			terminal: info.terminal,
			...(info.outcome === undefined ? {} : { outcome: info.outcome }),
			count: tasks.filter(task => task.status === info.name).length,
		})),
		...(spec.sort === undefined ? {} : { sort: spec.sort }),
		count: ordered.length,
		hiddenCount: Math.max(ordered.length - BOARD_COLUMN_CAP, 0),
		cards: ordered
			.slice(0, BOARD_COLUMN_CAP)
			.map(({ task, group }) => ({ ...cardOf(ctx, task), ...(group === undefined ? {} : { group }) })),
	};
}

/** The answer of GET /tasks/board (and of PUT / DELETE /board/config, which answer the board they leave). */
export function boardBody(ctx: OpenedProject, tasks: readonly BoardTask[], options: { projectParam: string }) {
	const statuses = listStatuses(ctx);
	const known = new Set(statuses.map(status => status.name));
	const { visible, note: finishedNote } = applyFinishedWindow(ctx, statuses, tasks, Date.now());
	const columns = columnSpecs(ctx, statuses).map(spec => buildColumn(ctx, spec, statuses, visible));
	const configured = ctx.config.board;
	return {
		columns,
		// What the "Configure columns" editor starts from: the stored layout, or one column per status.
		config: {
			isDefault: configured === undefined,
			...(configured?.finishedFor === undefined ? {} : { finishedFor: configured.finishedFor }),
			...(configured?.card === undefined ? {} : { card: configured.card }),
			columns: (
				configured?.columns ??
				statuses.map((status): BoardColumnConfig => ({ name: status.name, statuses: [status.name] }))
			).map(column => ({
				name: column.name,
				statuses: [...column.statuses],
				...(column.sort === undefined ? {} : { sort: column.sort }),
			})),
		},
		// Every status of the project: the editor offers them.
		allStatuses: statuses.map(status => ({
			name: status.name,
			tone: statusTone(ctx.config, status.name),
			terminal: status.terminal,
			...(status.outcome === undefined ? {} : { outcome: status.outcome }),
		})),
		version: boardVersion(ctx, visible),
		hasCards: tasks.length > 0,
		emptyText:
			tasks.length === 0 ? 'No task yet. Create the first one with the New task button of the Tasks page.' : null,
		warning: unknownStatusWarning(tasks.filter(task => !known.has(task.status))),
		hiddenNote: hiddenNote(ctx, tasks),
		finishedNote,
		tasksHref: tasksPageHref(ctx.project),
		projectParam: options.projectParam,
	};
}
