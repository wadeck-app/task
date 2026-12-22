import { reportOnce } from './reportOnce.js';

/**
 * The words of an authoring error: a prop the view must give a component, with what to add to the YAML. Shown by the component
 * (never a silent no-op) and logged once to the console.
 */
export function missingPropText(who: string, prop: string, fix: string): string {
	const text = `${who}: \`${prop}\` is not set. ${fix}`;
	reportOnce(text);
	return text;
}

/** The fix of a missing page action: the `$actions` entry to declare in the view and the prop that names it. */
export function missingActionFix(prop: string, entry: string, example: string): string {
	return `Declare \`${entry}\` under \`$actions\` of the view (${example}) and bind \`${prop}: ${entry}\` on the component; see board-page.yaml.`;
}

/** The fix of a missing `onRefresh` (the page's source reload), shared by the board components. */
export const REFRESH_FIX =
	'The board cannot be read again, so it will not follow changes. Declare the `board` source under `$sources` of the view and bind `onRefresh: $ctx.$refresh` on the component; see board-page.yaml.';
