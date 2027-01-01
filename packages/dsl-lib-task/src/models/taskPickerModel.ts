// The non-render logic of TaskPicker: the shape of a search row, the validation of the answer and the debounced search. No markup.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@wadeck-app/dsl-renderer';
import type { QueryRunner } from '@wadeck-app/dsl-renderer';
import { missingPropText } from '../shared/authoring.js';
import { ApiProblem, problemText } from '../actions/problems.js';

export interface PickerRow {
	/** The technical id: what the picked task is sent as. */
	id: string;
	/** What the row shows as the name of the task (`SHOP-12` with a project key, else the id). */
	taskKey: string;
	headline: string;
	status: string;
	statusText: string;
	tone: string;
}

/** The key of a hit: the answer must carry it (an older module does not: say so rather than show an id the user never typed). */
function taskKeyOf(item: Record<string, unknown>): string {
	if (typeof item['taskKey'] === 'string' && item['taskKey'] !== '') return item['taskKey'];
	throw new ApiProblem(
		'The task search answered without taskKey',
		'Update the task module: its search route names every task by its key.'
	);
}

/** The rows of the search answer; anything but a list is an {@link ApiProblem} with the fix. */
export function rowsOf(answer: unknown): PickerRow[] {
	if (!Array.isArray(answer)) {
		throw new ApiProblem(
			'The task search answered something unexpected',
			'Reload the page; if it persists, update the task module.'
		);
	}
	return answer
		.filter(
			(item): item is Record<string, unknown> =>
				typeof item === 'object' && item !== null && typeof item['id'] === 'string'
		)
		.map(item => ({
			id: String(item['id']),
			taskKey: taskKeyOf(item),
			headline: typeof item['headline'] === 'string' ? item['headline'] : '',
			status: typeof item['status'] === 'string' ? item['status'] : '',
			statusText: typeof item['statusText'] === 'string' ? item['statusText'] : String(item['status'] ?? ''),
			tone: typeof item['tone'] === 'string' ? item['tone'] : 'neutral',
		}));
}

export interface TaskSearchOptions {
	/** The view's `searchTasks` query runner (`$ctx.searchTasks`). Required: without it the search says what to add. */
	search?: QueryRunner | undefined;
	open: boolean;
	text: string;
	limit: number;
	debounceMs: number;
	projectParam: string | undefined;
	/** The excluded ids joined with a comma (a stable dependency). */
	excludedKey: string;
	excludeDescendantsOf: string | undefined;
	/** True when the next search must start at once (field just opened); reset by the search. */
	immediate: { current: boolean };
	/** Called after a successful answer, once the rows are stored. */
	onRows: () => void;
}

/** The text the search runs for: the typed one after `debounceMs` of silence, at once when the field was just opened. */
function useSettledText(
	active: boolean,
	text: string,
	debounceMs: number,
	immediate: { current: boolean }
): { settled: string; pending: boolean } {
	const [settled, setSettled] = useState(text);
	useEffect(() => {
		if (!active) {
			return undefined;
		}
		if (immediate.current || debounceMs <= 0) {
			immediate.current = false;
			setSettled(text);
			return undefined;
		}
		const timer = setTimeout(() => setSettled(text), debounceMs);
		return () => clearTimeout(timer);
		// `immediate` is a ref: it does not restart the wait.
	}, [active, text, debounceMs]);
	return { settled, pending: active && settled !== text };
}

/**
 * Searches the tasks while `open`; returns the rows, the loading flag and the problem. With a `search` runner (the page's `$queries` entry) the read is
 * `useQuery` over the debounced text; without one the problem says what to add (never a silent empty list).
 */
export function useTaskSearch(options: TaskSearchOptions): {
	rows: PickerRow[];
	loading: boolean;
	problem: string | null;
} {
	const { search, open, text, limit, debounceMs, projectParam, excludedKey, excludeDescendantsOf, immediate } = options;
	const onRowsRef = useRef(options.onRows);
	onRowsRef.current = options.onRows;

	const { settled, pending } = useSettledText(open && search !== undefined, text, debounceMs, immediate);
	const query = useQuery<unknown>(
		search,
		search !== undefined && open && !pending
			? {
					text: settled,
					limit: String(limit),
					projectRef: projectParam ?? '',
					exclude: excludedKey,
					descendantsOf: excludeDescendantsOf ?? '',
				}
			: null
	);
	const parsed = useMemo((): { rows: PickerRow[]; problem: string | null } => {
		if (query.data === undefined) {
			return { rows: [], problem: null };
		}
		try {
			return { rows: rowsOf(query.data), problem: null };
		} catch (error) {
			return { rows: [], problem: problemText(error) };
		}
	}, [query.data]);
	useEffect(() => {
		if (query.data !== undefined && parsed.problem === null) {
			onRowsRef.current();
		}
	}, [query.data, parsed.problem]);

	if (search === undefined) {
		return {
			rows: [],
			loading: false,
			problem: open
				? missingPropText(
						'TaskPicker',
						'search',
						'Tasks cannot be searched. Declare a `searchTasks` entry under `$queries` of the view (GET /api/modules/task/tasks/search) and bind `search: $ctx.searchTasks` on the component; see task-page.yaml.'
					)
				: null,
		};
	}
	const problem = query.error ?? parsed.problem;
	return {
		rows: problem === null || problem === undefined ? parsed.rows : [],
		loading: open && (pending || query.loading),
		problem: problem ?? null,
	};
}
