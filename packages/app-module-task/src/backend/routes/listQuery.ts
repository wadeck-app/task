// The filters and the order of GET /tasks: `priority=a,b`, `assignee=<name>`, `unassigned=true`, `available=true`, `order=<name>`, and the
// two views `actionable=true[&as=<name>]` (what `task next` would offer) and `open=true` (every non-terminal task).
// Parsing only: every rule (valid priorities, which filters exclude each other, the orderings that exist) is task-service's
// `listTasks`, whose errors reach the caller as a 400 with their hint.
import type { ListTasksInput } from '@wadeck-app/task-service';

import { RequestError } from '../http/errors.js';
import { booleanFlag, optionalQueryValue } from '../http/request.js';
import type { RouteRequest } from '../http/request.js';

type ListQuery = Pick<ListTasksInput, 'priorities' | 'assignee' | 'unassigned' | 'available' | 'order'>;

/** The view asked for with `actionable=true` or `open=true`, and the worker of `as=<name>` (with `actionable` or `available`). */
export interface ViewQuery {
	view?: 'actionable' | 'open';
	worker?: string;
}

const VIEW_HINT = 'Use ?actionable=true or ?open=true (or leave the flag out).';

/** Reads `actionable`, `open` and `as`; the rules between them and the other filters are checked here, the rest is task-service's. */
export function viewQueryFromRequest(query: RouteRequest['query']): ViewQuery {
	const actionable = booleanFlag(query, 'actionable', VIEW_HINT);
	const open = booleanFlag(query, 'open', VIEW_HINT);
	const worker = optionalQueryValue(query, 'as');
	if (actionable && open) {
		throw new RequestError(400, 'actionable and open cannot be combined', 'actionable is what task next would offer; open is every non-terminal task. Pick one.');
	}
	if (worker !== undefined && !actionable && query?.['available'] === undefined) {
		throw new RequestError(400, 'as only goes with actionable or available', 'Use ?actionable=true&as=<name> or ?available=true&as=<name>: the tasks assigned to that name are offered too.');
	}
	if (worker !== undefined && worker.trim() === '') {
		throw new RequestError(400, 'as needs a name, found a blank one', 'Give the worker name, e.g. ?as=w1.');
	}
	return {
		...(actionable ? { view: 'actionable' as const } : open ? { view: 'open' as const } : {}),
		...(worker === undefined ? {} : { worker: worker.trim() }),
	};
}

const FLAG_HINT = 'Use ?unassigned=true or ?available=true (or leave the flag out).';

/** `a,b` as a list; an empty entry (`a,,b`) is refused, never skipped. */
function commaList(name: string, value: string): string[] {
	const entries = value.split(',').map(entry => entry.trim());
	if (entries.some(entry => entry === '')) {
		throw new RequestError(
			400,
			`${name} has an empty entry: "${value}"`,
			`Give a comma separated list such as ?${name}=a,b without empty entries.`
		);
	}
	return entries;
}

/**
 * The list query of the request. With `conflictsWith` (the all-projects list, which cannot be filtered: priorities and the rest
 * belong to one project's config) any of these parameters is a 400 naming it, never silently ignored.
 */
export function listQueryFromRequest(query: RouteRequest['query'], conflictsWith?: string): ListQuery {
	const priority = optionalQueryValue(query, 'priority');
	const assignee = optionalQueryValue(query, 'assignee');
	const order = optionalQueryValue(query, 'order');
	const unassigned = booleanFlag(query, 'unassigned', FLAG_HINT);
	const available = booleanFlag(query, 'available', FLAG_HINT);
	if (conflictsWith !== undefined) {
		const used = [
			['priority', priority !== undefined],
			['assignee', assignee !== undefined],
			['unassigned', unassigned],
			['available', available],
			['order', order !== undefined],
			['actionable', optionalQueryValue(query, 'actionable') !== undefined],
			['open', optionalQueryValue(query, 'open') !== undefined],
			['as', optionalQueryValue(query, 'as') !== undefined],
		].find(([, present]) => present);
		if (used !== undefined) {
			throw new RequestError(
				400,
				`${String(used[0])} and ${conflictsWith} cannot be combined`,
				`The filters and the order belong to one project: use ?project=<id|name|alias> instead of ?${conflictsWith}=true.`
			);
		}
	}
	return {
		...(priority === undefined ? {} : { priorities: commaList('priority', priority) }),
		...(assignee === undefined ? {} : { assignee }),
		...(unassigned ? { unassigned } : {}),
		...(available ? { available } : {}),
		...(order === undefined ? {} : { order }),
	};
}
