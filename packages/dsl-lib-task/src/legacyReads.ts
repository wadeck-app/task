// The reads of the label combobox and the task picker through the host's `TaskApi`: the path of a view that gives the component no query runner.
// A page of this module declares `$queries` (`listLabels`, `searchTasks`) and binds them, so its components never come here. Contributed views cannot
// declare `$queries` yet, so a component without a runner keeps this one place.
// TODO(2026-12-24, app-core-owner): contributed views cannot declare $queries; remove with the nested contribution runner
import { useEffect, useRef, useState } from 'react';
import type { LabelSuggestion } from './labelComboboxModel.js';
import type { PickerRow, TaskSearchOptions } from './taskPickerModel.js';
import { getTaskApi, isAbort, problemText } from './taskApi.js';

/** Asks the labels route through the `TaskApi` while `enabled`; the answer is validated by the caller (`parse`). */
export function useLegacyLabels(
	enabled: boolean,
	projectParam: string | undefined,
	parse: (answer: unknown) => LabelSuggestion[]
): { fetched: LabelSuggestion[]; loading: boolean; loadProblem: string | null } {
	const [fetched, setFetched] = useState<LabelSuggestion[]>([]);
	const [loading, setLoading] = useState(false);
	const [loadProblem, setLoadProblem] = useState<string | null>(null);
	const parseRef = useRef(parse);
	parseRef.current = parse;

	useEffect(() => {
		if (!enabled) {
			return undefined;
		}
		const controller = new AbortController();
		setLoading(true);
		setLoadProblem(null);
		getTaskApi().listLabels(projectParam || undefined, controller.signal).then(
			answer => {
				if (controller.signal.aborted) {
					return;
				}
				try {
					setFetched(parseRef.current(answer));
				} catch (error) {
					setLoadProblem(problemText(error));
				}
				setLoading(false);
			},
			(error: unknown) => {
				if (isAbort(error) || controller.signal.aborted) {
					return;
				}
				setLoadProblem(problemText(error));
				setLoading(false);
			}
		);
		return () => controller.abort();
	}, [enabled, projectParam]);

	return { fetched, loading, loadProblem };
}

/** Searches the tasks through the `TaskApi` while `enabled` (debounced, aborted when the inputs change). `parse` validates the answer. */
export function useLegacySearch(
	enabled: boolean,
	options: TaskSearchOptions,
	parse: (answer: unknown) => PickerRow[]
): { rows: PickerRow[]; loading: boolean; problem: string | null } {
	const { text, limit, debounceMs, projectParam, excludedKey, excludeDescendantsOf, immediate } = options;
	const [rows, setRows] = useState<PickerRow[]>([]);
	const [loading, setLoading] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const onRowsRef = useRef(options.onRows);
	onRowsRef.current = options.onRows;
	const parseRef = useRef(parse);
	parseRef.current = parse;

	useEffect(() => {
		if (!enabled) {
			return undefined;
		}
		const controller = new AbortController();
		const delay = immediate.current ? 0 : debounceMs;
		immediate.current = false;
		setLoading(true);
		setProblem(null);
		const timer = setTimeout(() => {
			getTaskApi()
				.searchTasks(
					{
						q: text,
						limit,
						...(projectParam ? { project: projectParam } : {}),
						...(excludedKey ? { exclude: excludedKey } : {}),
						...(excludeDescendantsOf ? { excludeDescendantsOf } : {}),
					},
					controller.signal
				)
				.then(
					answer => {
						if (controller.signal.aborted) {
							return;
						}
						try {
							setRows(parseRef.current(answer));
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
		// `immediate` is a ref and `onRows` / `parse` are read through refs: none restarts the search.
	}, [enabled, text, limit, debounceMs, projectParam, excludedKey, excludeDescendantsOf]);

	return { rows, loading, problem };
}
