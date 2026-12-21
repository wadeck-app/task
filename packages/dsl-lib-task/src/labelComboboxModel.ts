// The non-render logic of LabelCombobox: the chip colour, the validation of the labels answer, the ranking of the suggestions and the fetch. No markup.
import { useEffect, useState } from 'react';
import { ApiProblem, getJson, isAbort, problemText } from './apiFetch.js';
import { CHIP_PALETTE, TONE_PILL, hashIndex, isTone } from './tones.js';

export interface LabelSuggestion {
	label: string;
	count: number;
}

export const MAX_OPTIONS = 8;

export function chipClass(label: string, colors: Record<string, string> | undefined): string {
	const given = colors?.[label];
	if (given !== undefined && isTone(given)) {
		return TONE_PILL[given];
	}
	return CHIP_PALETTE[hashIndex(label, CHIP_PALETTE.length)]!;
}

/** The suggestions of the labels answer; anything but a list is an {@link ApiProblem} with the fix. */
export function suggestionsOf(answer: unknown): LabelSuggestion[] {
	if (!Array.isArray(answer)) {
		throw new ApiProblem(
			'The label list answered something unexpected',
			'Reload the page; if it persists, update the task module.'
		);
	}
	return answer
		.filter(
			(item): item is Record<string, unknown> =>
				typeof item === 'object' && item !== null && typeof item['label'] === 'string'
		)
		.map(item => ({ label: String(item['label']), count: typeof item['count'] === 'number' ? item['count'] : 0 }));
}

/**
 * The suggestions to list for the typed text: the labels the task does not carry yet that contain the text, those
 * starting with it first, then the most used, then by name; at most {@link MAX_OPTIONS}.
 */
export function matchingSuggestions(
	known: LabelSuggestion[],
	currentLower: string[],
	lower: string
): LabelSuggestion[] {
	return known
		.filter(s => !currentLower.includes(s.label.toLowerCase()))
		.filter(s => lower === '' || s.label.toLowerCase().includes(lower))
		.sort((a, b) => {
			const ap = a.label.toLowerCase().startsWith(lower) ? 0 : 1;
			const bp = b.label.toLowerCase().startsWith(lower) ? 0 : 1;
			return ap - bp || b.count - a.count || a.label.localeCompare(b.label);
		})
		.slice(0, MAX_OPTIONS);
}

/** Asks the labels route while `enabled` (no suggestions were given); returns the labels, the loading flag and the problem. */
export function useFetchedLabels(
	enabled: boolean,
	projectParam: string | undefined,
	apiBase: string | undefined
): { fetched: LabelSuggestion[]; loading: boolean; loadProblem: string | null } {
	const [fetched, setFetched] = useState<LabelSuggestion[]>([]);
	const [loading, setLoading] = useState(false);
	const [loadProblem, setLoadProblem] = useState<string | null>(null);

	useEffect(() => {
		if (!enabled) {
			return undefined;
		}
		const controller = new AbortController();
		setLoading(true);
		setLoadProblem(null);
		getJson('/labels', { project: projectParam || undefined }, { signal: controller.signal, apiBase }).then(
			answer => {
				if (controller.signal.aborted) {
					return;
				}
				try {
					setFetched(suggestionsOf(answer));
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
		// Only the presence of the suggestions matters: a new array of the same suggestions must not refetch.
	}, [enabled, projectParam, apiBase]);

	return { fetched, loading, loadProblem };
}
