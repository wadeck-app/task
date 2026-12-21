// The pure model of the board columns editor: the draft, where a status lands, the snapshot to tell a change, the live text. No markup.
import { isColumnSort } from './boardModel.js';
import type { LayoutColumn, BoardConfigBody, ColumnSort, FinishedChoice } from './boardModel.js';

export interface DraftColumn {
	/** Stable identity while editing (names change). */
	id: number;
	name: string;
	statuses: string[];
	sort?: ColumnSort;
}

/** Where a dragged status chip would land: before `index` of the statuses of `column` (as drawn), shown on the chip `anchor`. */
export interface InsertPoint {
	column: number;
	index: number;
	anchor: string;
	side: 'before' | 'after';
}

/** The value of "Hide (no column)" in the select of a chip: the status leaves every column. */
export const HIDE = '__hide__';

/** A name for a new column that no other column has. */
export function freshColumnName(taken: readonly string[]): string {
	const lower = new Set(taken.map(name => name.trim().toLowerCase()));
	let candidate = 'New column';
	for (let n = 2; lower.has(candidate.toLowerCase()); n += 1) {
		candidate = `New column ${n}`;
	}
	return candidate;
}

export const shownName = (name: string): string => (name.trim() === '' ? '(unnamed column)' : name);

/**
 * The draft with `status` put in column `target` before `index` (an index of the statuses as drawn, the status itself
 * included when it is already there; absent = at the end), or in no column (hidden).
 */
export function placeStatus<T extends { id: number; statuses: string[] }>(
	draft: readonly T[],
	status: string,
	target: number | typeof HIDE,
	index?: number
): T[] {
	return draft.map(column => {
		const without = column.statuses.filter(name => name !== status);
		if (column.id !== target) {
			return without.length === column.statuses.length ? column : { ...column, statuses: without };
		}
		let at = index ?? without.length;
		const was = column.statuses.indexOf(status);
		// The index counts the status at its old place: the places after it move one back once it is lifted.
		if (index !== undefined && was !== -1 && was < index) {
			at -= 1;
		}
		at = Math.max(0, Math.min(at, without.length));
		return { ...column, statuses: [...without.slice(0, at), status, ...without.slice(at)] };
	});
}

/** The parts of a draft that are saved, as one string (to tell whether the user changed anything). */
export function draftSnapshot(draft: readonly DraftColumn[], finished: FinishedChoice): string {
	return JSON.stringify([draft.map(column => [column.name, column.statuses, column.sort ?? '']), finished]);
}

/** What the live region says once `status` was placed in `draft`. */
export function landedText(draft: readonly DraftColumn[], status: string): string {
	const column = draft.find(entry => entry.statuses.includes(status));
	if (column === undefined) {
		return `${status} is now hidden (no column)`;
	}
	const position = column.statuses.indexOf(status) + 1;
	return `${status} is now in column ${shownName(column.name)}, position ${position} of ${column.statuses.length}`;
}

/** The column `id` with its name replaced. */
export function renameColumn(draft: readonly DraftColumn[], id: number, name: string): DraftColumn[] {
	return draft.map(column => (column.id === id ? { ...column, name } : column));
}

/** The column `id` with its sort set to `value`, or with no sort when `value` is not a column sort (the status order). */
export function setColumnSort(draft: readonly DraftColumn[], id: number, value: string): DraftColumn[] {
	return draft.map(column => {
		if (column.id !== id) {
			return column;
		}
		const { sort: _previous, ...rest } = column;
		return isColumnSort(value) ? { ...rest, sort: value } : rest;
	});
}

function reorder(draft: readonly DraftColumn[], from: number, to: number): DraftColumn[] {
	const next = [...draft];
	const [item] = next.splice(from, 1);
	next.splice(to, 0, item!);
	return next;
}

/** The column `id` one place earlier (-1) or later (1); the same list when it cannot move. */
export function moveColumnBy(draft: DraftColumn[], id: number, delta: -1 | 1): DraftColumn[] {
	const from = draft.findIndex(column => column.id === id);
	const to = from + delta;
	return from === -1 || to < 0 || to >= draft.length ? draft : reorder(draft, from, to);
}

/** The column `id` at the place of column `targetId`; the same list when either is unknown or they are the same. */
export function moveColumnBefore(draft: DraftColumn[], id: number, targetId: number): DraftColumn[] {
	const from = draft.findIndex(column => column.id === id);
	const to = draft.findIndex(column => column.id === targetId);
	return from === -1 || to === -1 || from === to ? draft : reorder(draft, from, to);
}

/** The draft the editor starts from: one entry per stored column, identified by its position. */
export function draftFromLayout(columns: readonly LayoutColumn[]): DraftColumn[] {
	return columns.map((column, index) => ({
		id: index,
		name: column.name,
		statuses: [...column.statuses],
		...(column.sort === undefined ? {} : { sort: column.sort }),
	}));
}

/** The body to store: the columns with their statuses in the order arranged (`sort` left out for the default order). */
export function draftToConfigBody(draft: readonly DraftColumn[], finished: FinishedChoice): BoardConfigBody {
	return {
		columns: draft.map(column => ({
			name: column.name,
			statuses: column.statuses,
			...(column.sort === undefined ? {} : { sort: column.sort }),
		})),
		...(finished === 'none' ? {} : { finishedFor: finished }),
	};
}

/** The statuses in no column, in the project order: not on the board. */
export function hiddenStatuses(draft: readonly DraftColumn[], allStatuses: readonly { name: string }[]): string[] {
	const placed = new Set(draft.flatMap(column => column.statuses));
	return allStatuses.filter(status => !placed.has(status.name)).map(status => status.name);
}

/** Whether a drag over a status chip changed the insert point (column, anchor chip, side). */
export function insertPointChanged(previous: InsertPoint | null, point: InsertPoint): boolean {
	return (
		previous === null ||
		previous.anchor !== point.anchor ||
		previous.side !== point.side ||
		previous.column !== point.column
	);
}
