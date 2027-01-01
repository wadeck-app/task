// The non-render logic of LabelCombobox: the chip colour, the validation of the labels answer, the ranking of the suggestions and the fetch. No markup.
import { useMemo } from 'react';
import { useQuery } from '@wadeck-app/dsl-renderer';
import type { QueryRunner } from '@wadeck-app/dsl-renderer';
import { missingPropText } from '../shared/authoring.js';
import { ApiProblem, problemText } from '../actions/problems.js';
import { CHIP_PALETTE, TONE_PILL, hashIndex, isTone } from '../shared/tones.js';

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

/**
 * Asks for the labels while `enabled` (no suggestions were given); returns the labels, the loading flag and the problem. The read is the view's
 * `listLabels` query (`$queries`, bound as `listLabels: $ctx.listLabels`) through `useQuery`: without the runner the problem says what to add (never a silent empty list).
 */
export function useFetchedLabels(
	enabled: boolean,
	projectParam: string | undefined,
	listLabels?: QueryRunner
): { fetched: LabelSuggestion[]; loading: boolean; loadProblem: string | null } {
	const query = useQuery<unknown>(listLabels, enabled && listLabels !== undefined ? { projectRef: projectParam ?? '' } : null);
	const parsed = useMemo((): { fetched: LabelSuggestion[]; problem: string | null } => {
		if (query.data === undefined) {
			return { fetched: [], problem: null };
		}
		try {
			return { fetched: suggestionsOf(query.data), problem: null };
		} catch (error) {
			return { fetched: [], problem: problemText(error) };
		}
	}, [query.data]);

	if (listLabels === undefined) {
		return {
			fetched: [],
			loading: false,
			loadProblem: enabled
				? missingPropText(
						'LabelCombobox',
						'listLabels',
						'The labels cannot be suggested. Declare a `listLabels` entry under `$queries` of the view (GET /api/modules/task/labels?project={projectRef?}) and bind `listLabels: $ctx.listLabels` on the component; see task-page.yaml.'
					)
				: null,
		};
	}
	return { fetched: parsed.fetched, loading: enabled && query.loading, loadProblem: query.error ?? parsed.problem };
}
