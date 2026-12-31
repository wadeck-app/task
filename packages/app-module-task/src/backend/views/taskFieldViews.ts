// View models of priority, assignee and its lease (the task page and the Tasks list). Presentation only: the rules (valid priorities,
// what a lease is) are task-core's and task-service's; this file only words and flags what they hold.
import type { TaskRecord, TaskSummary } from '@wadeck-app/task-core';

import { shortUtcTime } from './display.js';

/** What the views need of the project config. */
export interface PriorityConfig {
	/** The valid priorities, highest first. */
	priorities: string[];
	defaults: { priority: string };
}

export type PriorityTone = 'danger' | 'warning' | 'neutral';

/**
 * The colour of a priority by its rank in the project's list (highest first): the first is `danger`, the second `warning`, every
 * other one `neutral`. A project with a single priority has no "most urgent" one: it stays `neutral`. The names do not matter, so a
 * project that calls them p0, p1... gets the same colours.
 */
export function priorityTone(config: PriorityConfig, priority: string): PriorityTone {
	if (config.priorities.length < 2) return 'neutral';
	const rank = config.priorities.indexOf(priority);
	if (rank === 0) return 'danger';
	return rank === 1 ? 'warning' : 'neutral';
}

/**
 * The options of the priority picker: "None" first (an empty value clears the priority, so the project default applies again),
 * then the project's priorities, highest first, each with its tone.
 */
export function priorityOptionRows(
	config: PriorityConfig
): Array<{ value: string; label: string; tone: PriorityTone }> {
	return [
		{ value: '', label: `None (default: ${config.defaults.priority})`, tone: 'neutral' },
		...config.priorities.map(priority => ({
			value: priority,
			label: priority,
			tone: priorityTone(config, priority),
		})),
	];
}

/** The priority a task has: the stored one, else the project default. */
export function effectivePriority(config: PriorityConfig, record: Pick<TaskSummary, 'priority'>): string {
	return record.priority ?? config.defaults.priority;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "less than a minute", "12 min", "3 h 5 min", "2 d 4 h": a span, rounded down to the minute. */
export function spanText(ms: number): string {
	const span = Math.max(ms, 0);
	if (span < MINUTE) return 'less than a minute';
	if (span < HOUR) return `${Math.floor(span / MINUTE)} min`;
	if (span < DAY) {
		const minutes = Math.floor((span % HOUR) / MINUTE);
		return minutes === 0 ? `${Math.floor(span / HOUR)} h` : `${Math.floor(span / HOUR)} h ${minutes} min`;
	}
	const hours = Math.floor((span % DAY) / HOUR);
	return hours === 0 ? `${Math.floor(span / DAY)} d` : `${Math.floor(span / DAY)} d ${hours} h`;
}

export interface LeaseView {
	/** Set only when a lease is stored: its end is at or before `now`. Absent when the stored end is not a date. */
	leaseExpired?: boolean;
	/** "held until 14:30 UTC, 12 min left" / "lease expired 3 min ago" / a sentence naming an unreadable end; absent without a lease. */
	leaseText?: string;
	/** The same with absolute times only, for a view that is not redrawn as time passes (the board). */
	leaseEndText?: string;
	/** Somebody holds the task under a lease: changing it needs take over or release. An unreadable lease is never over. */
	leaseLive: boolean;
}

/** The facts about the lease of a task, judged at `now`. */
export function leaseView(record: Pick<TaskSummary, 'assignee' | 'claimUntil'>, now: Date): LeaseView {
	if (record.claimUntil === undefined) return { leaseLive: false };
	const end = Date.parse(record.claimUntil);
	if (Number.isNaN(end)) {
		const text = `the lease end "${record.claimUntil}" is not a valid date: take the task over or release it to repair it`;
		// A lease that cannot be read is never over (the store and the list agree).
		return { leaseText: text, leaseEndText: text, leaseLive: record.assignee !== undefined };
	}
	const iso = new Date(end).toISOString();
	// The date only when the lease ends on another UTC day than today.
	const sameDay = iso.slice(0, 10) === now.toISOString().slice(0, 10);
	const when = sameDay ? shortUtcTime(iso).slice(11) : shortUtcTime(iso);
	if (end <= now.getTime()) {
		return {
			leaseExpired: true,
			leaseText: `lease expired ${spanText(now.getTime() - end)} ago`,
			leaseEndText: `lease expired at ${when} UTC`,
			leaseLive: false,
		};
	}
	return {
		leaseExpired: false,
		leaseText: `held until ${when} UTC, ${spanText(end - now.getTime())} left`,
		leaseEndText: `held until ${when} UTC`,
		leaseLive: record.assignee !== undefined,
	};
}

/**
 * The rows of the Tasks list with the texts of the Priority and Assignee columns: `priority` (effective, never absent),
 * `priorityText` (the same, "(default)" when it is the project default), `priorityIsDefault`, `assignee` ('' when nobody) and
 * `leaseText` ('' without a lease; else until when). A row of a list asked with a filter already carries `priority` and `leaseExpired`.
 */
export function withFieldTexts<T extends Pick<TaskSummary, 'priority' | 'assignee' | 'claimUntil'>>(
	config: PriorityConfig,
	rows: T[],
	now: Date
): Array<
	T & { priority: string; priorityText: string; priorityIsDefault: boolean; assignee: string; leaseText: string }
> {
	return rows.map(row => {
		const priority = effectivePriority(config, row);
		const isDefault = row.priority === undefined;
		return {
			...row,
			priority,
			priorityText: isDefault ? `${priority} (default)` : priority,
			priorityIsDefault: isDefault,
			assignee: row.assignee ?? '',
			leaseText: leaseView(row, now).leaseText ?? '',
		};
	});
}

/**
 * What `GET /tasks/:id` says about priority and assignee. `supports*` come from the capabilities of the project's storage: a
 * view hides the controls of a storage that cannot carry the field instead of offering a change that always fails.
 */
export function taskFieldFacts(
	config: PriorityConfig,
	record: TaskRecord,
	capabilities: { priority: boolean; assignee: boolean },
	now: Date
) {
	const priority = effectivePriority(config, record);
	const lease = leaseView(record, now);
	const assignee = record.assignee ?? '';
	return {
		priority,
		priorityIsDefault: record.priority === undefined,
		priorityTone: priorityTone(config, priority),
		priorityOptions: priorityOptionRows(config),
		supportsPriority: capabilities.priority,
		assignee,
		hasAssignee: assignee !== '',
		noAssignee: assignee === '',
		supportsAssignee: capabilities.assignee,
		claimUntil: record.claimUntil ?? null,
		leaseExpired: lease.leaseExpired ?? null,
		leaseText: lease.leaseText ?? null,
		// The DSL has no negation: `leaseHeld` (a live lease) and `leaseOpen` (no lease, or one that ran out) are exclusive.
		leaseHeld: lease.leaseLive,
		leaseOpen: !lease.leaseLive,
		// The warning above the take over and release forms.
		takeOverText: lease.leaseLive
			? `"${assignee}" holds this task. Take over or Release ends the lease; "${assignee}" is not told.`
			: null,
	};
}

/**
 * The bodies of the forms of priority and assignee (`forms.priority`, `forms.assignee`, `forms.takeOver`, `forms.release`): each
 * carries the encoded project and is posted as is, like `forms.delete`.
 */
export function taskFieldForms(record: TaskRecord, projectParam: string) {
	// `id` fills the {id} of the action url: a Form takes its placeholders from its own data, not from the page.
	const base = { projectParam, id: record.id };
	const assignee = record.assignee;
	return {
		// The value of the picker: the STORED priority ('' = none, the default applies).
		priority: { projectParam, priority: record.priority ?? '' },
		// An empty name clears it.
		assignee: { ...base, assignee: assignee ?? '' },
		// Over a live lease: the dialog's own button sends `force`. The name is the person taking over, never the holder.
		takeOver: { ...base, assignee: '', force: true },
		// Only while the holder is still the one shown.
		release: { ...base, assignee: '', ...(assignee === undefined ? {} : { expected: assignee }) },
	};
}
