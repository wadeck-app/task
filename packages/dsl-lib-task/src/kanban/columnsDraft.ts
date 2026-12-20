// The pure model of the board columns editor: the draft, where a status lands, the snapshot to tell a change, the live text. No markup.
import type { ColumnSort, FinishedChoice } from './boardModel.js';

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
