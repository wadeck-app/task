// The flags of `task list` and the way they read their values: parsing only, the rules (valid statuses, priorities, orders, limits)
// are task-service's. Shared with `task next`, which takes the same --status / --priority / --order / --fresh.
import { LIST_LIMIT_MAX } from '@wadeck-app/task-service';

/** A flag value that is missing, or starts with "-" (the next flag, not a value): said once, the same way for every flag. */
export function valueProblem(flag: string, value: string | undefined): string | undefined {
	if (value === undefined) return `${flag} requires a value`;
	if (value.startsWith('-'))
		return `${flag} requires a value, found ${JSON.stringify(value)} (a value cannot start with "-")`;
	return undefined;
}

/** A value flag typed twice is refused (the second value would silently win or be lost). */
export function repeatedProblem(flag: string, alreadyGiven: boolean): string | undefined {
	return alreadyGiven
		? `${flag} was given twice: give it once (several values go in one list, for example ${flag} a,b)`
		: undefined;
}

/** `a,b` to ['a', 'b']; a blank entry (`a,,b`, `,`) is a problem sentence, never dropped silently. */
export function parseCommaList(flag: string, value: string): string[] | string {
	const items = value.split(',').map(item => item.trim());
	if (items.some(item => item === '')) {
		return `${flag} ${JSON.stringify(value)} has an empty entry: give names separated by single commas, for example ${flag} a,b`;
	}
	return items;
}

/**
 * `task next`, `list --actionable` and `list --available` offer open tasks only: a terminal status in `--status` is refused before
 * anything is read. Unknown statuses are left to task-service.
 */
export function closedStatusProblem(
	requested: readonly string[] | undefined,
	config: { statuses: readonly string[]; terminalStatuses: readonly string[] },
	view: string
): { problem: string; hint: string } | undefined {
	const closed = requested?.find(status => config.terminalStatuses.includes(status));
	if (closed === undefined) return undefined;
	const open = config.statuses.filter(status => !config.terminalStatuses.includes(status));
	return {
		problem: `--status: "${closed}" is a closed status, and ${view} only offers open tasks`,
		hint: `Valid statuses here: ${open.join(', ') || '(none: every status of this project is closed)'}. To read closed tasks use task list --status ${closed}.`,
	};
}

/** The flags `task list` and `task next` share. */
export interface SelectionFlags {
	statuses?: string[];
	priorities?: string[];
	order?: string;
	fresh: boolean;
}

/** The list-only flags that select and cut. */
export interface ListFlags extends SelectionFlags {
	assignee?: string;
	unassigned: boolean;
	available: boolean;
	/** `--actionable`: what `task next` would offer (rows carry `assignee`, `claimUntil` and `blockedBy`). */
	actionable: boolean;
	/** `--open`: every non-terminal task (rows carry `assignee`, `claimUntil` and `blockedBy`). */
	open: boolean;
	/** `--as <name>` (with `--actionable` or `--available`): the worker asking; tasks assigned to that name are offered too. */
	as?: string;
	limit?: number;
	/** `--label a,b`: tasks carrying any of these labels. */
	labels?: string[];
}

/** The new flags of a list that were typed, in the order typed (for the conflict messages). */
export function dispatchFlagsUsed(flags: ListFlags): string[] {
	return [
		...(flags.statuses === undefined ? [] : ['--status']),
		...(flags.assignee === undefined ? [] : ['--assignee']),
		...(flags.unassigned ? ['--unassigned'] : []),
		...(flags.available ? ['--available'] : []),
		...(flags.actionable ? ['--actionable'] : []),
		...(flags.open ? ['--open'] : []),
		...(flags.as === undefined ? [] : ['--as']),
		...(flags.priorities === undefined ? [] : ['--priority']),
		...(flags.labels === undefined ? [] : ['--label']),
		...(flags.order === undefined ? [] : ['--order']),
		...(flags.limit === undefined ? [] : ['--limit']),
		...(flags.fresh ? ['--fresh'] : []),
	];
}

/**
 * Reads one of the shared selection flags at `rest[index]`. Returns undefined when `rest[index]` is not one of them, `{ consumed }` (the
 * extra arguments taken) when it was applied to `flags`, or `{ problem }`.
 */
export function readSelectionFlag(
	rest: string[],
	index: number,
	flags: SelectionFlags
): { consumed: number } | { problem: string } | undefined {
	const arg = rest[index]!;
	if (arg === '--fresh') {
		flags.fresh = true;
		return { consumed: 0 };
	}
	if (arg !== '--status' && arg !== '--priority' && arg !== '--order') return undefined;
	const value = rest[index + 1];
	const problem = valueProblem(arg, value);
	if (problem !== undefined) return { problem };
	const repeated = repeatedProblem(
		arg,
		arg === '--order'
			? flags.order !== undefined
			: arg === '--status'
				? flags.statuses !== undefined
				: flags.priorities !== undefined
	);
	if (repeated !== undefined) return { problem: repeated };
	if (arg === '--order') {
		flags.order = value!;
		return { consumed: 1 };
	}
	const list = parseCommaList(arg, value!);
	if (typeof list === 'string') return { problem: list };
	if (arg === '--status') flags.statuses = list;
	else flags.priorities = list;
	return { consumed: 1 };
}

/** `--label a,b`, with the same rules as `--status`: a comma list, given once. */
function readLabelFlag(value: string | undefined, flags: ListFlags): { consumed: number } | { problem: string } {
	const problem = valueProblem('--label', value) ?? repeatedProblem('--label', flags.labels !== undefined);
	if (problem !== undefined) return { problem };
	const list = parseCommaList('--label', value!);
	if (typeof list === 'string') return { problem: list };
	flags.labels = list;
	return { consumed: 1 };
}

/** Reads one of the list-only flags (`--assignee`, `--unassigned`, `--available`, `--actionable`, `--open`, `--as`, `--limit`, `--label`) at `rest[index]`; same answer as {@link readSelectionFlag}. */
export function readListOnlyFlag(
	rest: string[],
	index: number,
	flags: ListFlags
): { consumed: number } | { problem: string } | undefined {
	const arg = rest[index]!;
	if (arg === '--unassigned') {
		flags.unassigned = true;
		return { consumed: 0 };
	}
	if (arg === '--available') {
		flags.available = true;
		return { consumed: 0 };
	}
	if (arg === '--actionable') {
		flags.actionable = true;
		return { consumed: 0 };
	}
	if (arg === '--open') {
		flags.open = true;
		return { consumed: 0 };
	}
	if (arg === '--label') return readLabelFlag(rest[index + 1], flags);
	if (arg !== '--assignee' && arg !== '--limit' && arg !== '--as') return undefined;
	const value = rest[index + 1];
	const problem = valueProblem(arg, value);
	if (problem !== undefined) return { problem };
	const repeated = repeatedProblem(
		arg,
		arg === '--assignee' ? flags.assignee !== undefined : arg === '--as' ? flags.as !== undefined : flags.limit !== undefined
	);
	if (repeated !== undefined) return { problem: repeated };
	if (arg === '--as') {
		if (value!.trim() === '') return { problem: '--as requires a name, found a blank one' };
		flags.as = value!;
		return { consumed: 1 };
	}
	if (arg === '--assignee') {
		if (value!.trim() === '') return { problem: '--assignee requires a name, found a blank one' };
		flags.assignee = value!;
		return { consumed: 1 };
	}
	if (!/^\d+$/.test(value!) || Number(value) < 1 || Number(value) > LIST_LIMIT_MAX) {
		return { problem: `--limit ${JSON.stringify(value)} is not a whole number from 1 to ${LIST_LIMIT_MAX}` };
	}
	flags.limit = Number(value);
	return { consumed: 1 };
}
