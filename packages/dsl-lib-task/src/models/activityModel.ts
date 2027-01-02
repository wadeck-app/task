// The pure model of the activity feed: the row shapes, the filters, the kinds and the relative time. No markup.
import type { Tone } from '../shared/tones.js';

export interface ActivityDetails {
	/** The value before, drawn struck through and muted. */
	old?: string;
	/** The value after. */
	new?: string;
	/** The value before, as the route names it (same as `old`). */
	oldValue?: string;
	/** The value after, as the route names it (same as `new`). */
	newValue?: string;
}

export interface ActivityRow {
	/** ISO 8601 instant. The tooltip of the time shows it in UTC. */
	at: string;
	/** What happened (`status`, `type`, `parent`, `link`, `label`, `meta`, `description`, `created`...): picks the icon and the filter. */
	kind: string;
	/** The route's own icon hint; the icon comes from `kind`. */
	icon?: string;
	/** Overrides the colour of the kind. */
	tone?: string;
	/** The sentence (`Status: todo to done`); for a `comment` row, the whole text of the comment. */
	text: string;
	/** Who did it; the author of a comment (absent when none was named). */
	actor?: string;
	/** A preview of the change: a text, or the old and new values. */
	details?: string | ActivityDetails;
	/** The day heading above the row (`Today`, `Yesterday`, `2026-11-06`); consecutive rows with the same group share it. */
	group?: string;
}

/**
 * The HISTORY filter: changes to the properties of the task, i.e. who/what it is linked to and how it is classified.
 * It leaves out the creation, the edits of the title and the description (text, not properties) and any kind this
 * component does not know (those stay under All).
 */
export const HISTORY_KINDS: readonly string[] = [
	'status',
	'type',
	'parent',
	'child-added',
	'child-removed',
	'link',
	'unlink',
	'label',
	'meta',
	'unblocked',
	'priority',
	'assignee',
	'claim',
	'release',
];

// @formatter:off
export const KIND_TONE: Record<string, Tone> = {
	created: 'info',
	status: 'neutral',
	type: 'neutral',
	parent: 'purple',
	'child-added': 'neutral',
	'child-removed': 'neutral',
	link: 'purple',
	unlink: 'purple',
	label: 'neutral',
	meta: 'neutral',
	unblocked: 'success',
	title: 'neutral',
	description: 'neutral',
	text: 'neutral',
	comment: 'neutral',
	'comment-edited': 'neutral',
	'comment-removed': 'neutral',
	priority: 'neutral',
	assignee: 'neutral',
	claim: 'info',
	lease: 'info',
	release: 'neutral',
	deleted: 'danger',
};

export const FILTER_LABEL: Record<string, string> = {
	all: 'All',
	history: 'History',
	lease: 'Leases',
};
// @formatter:on

export const COLLAPSE_CHARS = 140;
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** "5 minutes ago" for a recent instant, the UTC date beyond 30 days, the raw text for something that is not a date. */
export function relativeTime(at: string, nowMs: number): string {
	const time = Date.parse(at);
	if (Number.isNaN(time)) {
		return at;
	}
	const age = nowMs - time;
	if (age < MINUTE) {
		return 'just now';
	}
	const plural = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
	if (age < HOUR) {
		return plural(Math.floor(age / MINUTE), 'minute');
	}
	if (age < DAY) {
		return plural(Math.floor(age / HOUR), 'hour');
	}
	if (age < 30 * DAY) {
		return plural(Math.floor(age / DAY), 'day');
	}
	return new Date(time).toISOString().slice(0, 10);
}

/** The kinds the route sends per side of a change, folded onto the kind that picks the icon, the tone and the filter. */
// @formatter:off
export const KIND_ALIAS: Record<string, string> = {
	'label-added': 'label',
	'label-removed': 'label',
	'meta-set': 'meta',
	'meta-removed': 'meta',
	'link-added': 'link',
	'link-removed': 'unlink',
};
// @formatter:on

export function normalKind(kind: string): string {
	return KIND_ALIAS[kind] ?? kind;
}

export function filterLabel(id: string): string {
	return FILTER_LABEL[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
}

export function matches(filter: string, row: ActivityRow): boolean {
	if (filter === 'all') {
		// Lease renewals repeat for as long as a worker holds a task: they have their own tab.
		return row.kind !== 'lease';
	}
	if (filter === 'history') {
		return HISTORY_KINDS.includes(normalKind(row.kind));
	}
	// The comments themselves (not the notes that one was edited or removed, which stay under All activity).
	if (filter === 'comments') {
		return row.kind === 'comment';
	}
	return row.kind === filter || normalKind(row.kind) === filter;
}

export function detailsLength(details: ActivityRow['details']): number {
	if (typeof details === 'string') {
		return details.length + (details.split('\n').length > 3 ? COLLAPSE_CHARS : 0);
	}
	const { before, after } = details === undefined ? ({} as { before?: string; after?: string }) : sides(details);
	return (before?.length ?? 0) + (after?.length ?? 0);
}

/** The two values of a change, whichever pair of names the route used. */
export function sides(details: ActivityDetails): { before?: string; after?: string } {
	return { before: details.old ?? details.oldValue, after: details.new ?? details.newValue };
}
