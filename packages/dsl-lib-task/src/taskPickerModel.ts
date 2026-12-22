// The non-render logic of TaskPicker: the shape of a search row, the validation of the answer and the debounced search. No markup.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@wadeck-app/dsl-renderer';
import type { QueryRunner } from '@wadeck-app/dsl-renderer';
import { useLegacySearch } from './legacyReads.js';
import { ApiProblem, problemText } from './taskApi.js';

export interface PickerRow {
	id: string;
	headline: string;
	status: string;
	statusText: string;
	tone: string;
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
			headline: typeof item['headline'] === 'string' ? item['headline'] : '',
			status: typeof item['status'] === 'string' ? item['status'] : '',
			statusText: typeof item['statusText'] === 'string' ? item['statusText'] : String(item['status'] ?? ''),
			tone: typeof item['tone'] === 'string' ? item['tone'] : 'neutral',
		}));
}

export interface TaskSearchOptions {
	/** The page's `searchTasks` query runner (`$ctx.searchTasks`). Without it the search goes through the host's `TaskApi` (contributed views). */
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
 * `useQuery` over the debounced text; without one it is the `TaskApi` of the host (see legacyReads.ts).
 */
export function useTaskSearch(options: TaskSearchOptions): {
	rows: PickerRow[];
	loading: boolean;
	problem: string | null;
} {
	const { search, open, text, limit, debounceMs, projectParam, excludedKey, excludeDescendantsOf, immediate } = options;
	const onRowsRef = useRef(options.onRows);
	onRowsRef.current = options.onRows;

	const legacy = useLegacySearch(open && search === undefined, options, rowsOf);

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
		return legacy;
	}
	const problem = query.error ?? parsed.problem;
	return {
		rows: problem === null || problem === undefined ? parsed.rows : [],
		loading: open && (pending || query.loading),
		problem: problem ?? null,
	};
}
