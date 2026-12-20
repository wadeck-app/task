import { InvalidTaskTextError } from '../errors.js';

/**
 * The metadata key that holds the "not before" date of a task: an instant (ISO 8601, UTC) before which the task cannot be
 * worked. Stored as metadata so every storage holds it (local, github, gitlab, remote) with no protocol or migration change.
 */
export const NOT_BEFORE_META_KEY = 'notBefore';

// Date, time and an explicit zone: a date without a zone would mean "my midnight", which another machine reads differently.
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

const NOT_BEFORE_HINT =
	'Give an instant with its time zone, e.g. 2026-12-20T15:40Z or 2026-12-20T16:40+01:00 (task new "<title>" --not-before <iso>).';

/** The instant as UTC ISO text, or a refusal that names the fix; nothing is written for a refused one. */
export function normalizeNotBefore(raw: string): string {
	const text = raw.trim();
	if (text === '') {
		throw new InvalidTaskTextError('the not-before date is empty', `${NOT_BEFORE_HINT} To remove it: task unset-not-before <id>.`);
	}
	const ms = ISO_WITH_ZONE.test(text) ? Date.parse(text) : Number.NaN;
	if (Number.isNaN(ms)) {
		throw new InvalidTaskTextError(`"${text}" is not a date with a time zone`, NOT_BEFORE_HINT);
	}
	return new Date(ms).toISOString();
}

/** The stored value of a task, as it is (absent when none). */
export function notBeforeOf(meta: Readonly<Record<string, string>> | undefined): string | undefined {
	return Object.hasOwn(meta ?? {}, NOT_BEFORE_META_KEY) ? meta![NOT_BEFORE_META_KEY] : undefined;
}

/**
 * True while the task cannot be worked yet. A stored value that is not a valid instant (written by hand on a forge, say) counts
 * as "not yet": a task nobody can read the date of is never offered, and its value stays visible in the open view.
 */
export function isBeforeNotBefore(meta: Readonly<Record<string, string>> | undefined, now: Date): boolean {
	const stored = notBeforeOf(meta);
	if (stored === undefined) return false;
	const ms = ISO_WITH_ZONE.test(stored) ? Date.parse(stored) : Number.NaN;
	return Number.isNaN(ms) || now.getTime() < ms;
}
