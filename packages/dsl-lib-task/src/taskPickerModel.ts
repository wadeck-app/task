// The non-render logic of TaskPicker: the shape of a search row, the validation of the answer and the debounced search. No markup.
import { useEffect, useRef, useState } from 'react';
import { ApiProblem, getJson, isAbort, problemText } from './apiFetch.js';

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
	open: boolean;
	text: string;
	limit: number;
	debounceMs: number;
	projectParam: string | undefined;
	/** The excluded ids joined with a comma (a stable dependency). */
	excludedKey: string;
	excludeDescendantsOf: string | undefined;
	apiBase: string | undefined;
	/** True when the next search must start at once (field just opened); reset by the search. */
	immediate: { current: boolean };
	/** Called after a successful answer, once the rows are stored. */
	onRows: () => void;
}

/** Searches the tasks while `open` (debounced, aborted when the inputs change); returns the rows, the loading flag and the problem. */
export function useTaskSearch(options: TaskSearchOptions): {
	rows: PickerRow[];
	loading: boolean;
	problem: string | null;
} {
	const { open, text, limit, debounceMs, projectParam, excludedKey, excludeDescendantsOf, apiBase, immediate } = options;
	const [rows, setRows] = useState<PickerRow[]>([]);
	const [loading, setLoading] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const onRowsRef = useRef(options.onRows);
	onRowsRef.current = options.onRows;

	useEffect(() => {
		if (!open) {
			return undefined;
		}
		const controller = new AbortController();
		const delay = immediate.current ? 0 : debounceMs;
		immediate.current = false;
		setLoading(true);
		setProblem(null);
		const timer = setTimeout(() => {
			getJson(
				'/tasks/search',
				{
					q: text,
					limit,
					project: projectParam || undefined,
					exclude: excludedKey || undefined,
					excludeDescendantsOf: excludeDescendantsOf || undefined,
				},
				{ signal: controller.signal, apiBase }
			).then(
				answer => {
					if (controller.signal.aborted) {
						return;
					}
					try {
						setRows(rowsOf(answer));
						onRowsRef.current();
					} catch (error) {
						setRows([]);
						setProblem(problemText(error));
					}
					setLoading(false);
				},
				(error: unknown) => {
					if (isAbort(error) || controller.signal.aborted) {
						return;
					}
					setRows([]);
					setProblem(problemText(error));
					setLoading(false);
				}
			);
		}, delay);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
		// `immediate` is a ref and `onRows` is read through a ref: neither restarts the search.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, text, limit, debounceMs, projectParam, excludedKey, excludeDescendantsOf, apiBase]);

	return { rows, loading, problem };
}
