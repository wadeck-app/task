// Priority and assignee of a task: POST /tasks/:id/{priority,assignee}. The rules (the valid priorities, the lease a worker takes,
// who may change a leased task) are task-core's and task-service's; the routes parse the body and deliver the events. The web user
// is a person, so no route takes a lease: a lease is only ever taken over or released here.
import {
	clearTaskAssignee,
	clearTaskPriority,
	setTaskAssignee,
	setTaskPriority,
} from '@wadeck-app/task-service';
import type { TaskChangeResult } from '@wadeck-app/task-service';

import { RequestError } from '../http/errors.js';
import { bodyObject } from '../http/request.js';
import type { RouteAnswer } from '../http/request.js';
import { undeliveredFields } from '../http/undelivered.js';
import { taskId } from './routeKit.js';
import type { RouteKit } from './routeKit.js';

const PRIORITY_USAGE =
	'Send a JSON body { "priority": string } (one of the project priorities; an empty string clears it and the project default applies again).';
const ASSIGNEE_USAGE =
	'Send a JSON body { "assignee": string (free text, 1 to 100 characters, one line; an empty string clears it), "expected"?: string (change only while this name is the assignee; null, when assigning: while nobody is), "force"?: boolean }: force or a matching expected is needed over a live lease of someone else.';

/** A string field that may be empty (an empty value clears the field); anything else, absent included, is a 400. */
function stringField(source: Record<string, unknown>, field: string, usage: string): string {
	const value = source[field];
	if (typeof value !== 'string') {
		throw new RequestError(400, `${field} must be a string (it may be empty)`, usage);
	}
	return value;
}

/** An optional boolean of the body (`true` / `false`); anything else is a 400, a text "true" included (no coercion). */
function optionalBoolean(source: Record<string, unknown>, field: string, usage: string): boolean | undefined {
	const value = source[field];
	if (value === undefined) return undefined;
	if (typeof value !== 'boolean') {
		throw new RequestError(400, `${field} must be true or false when given`, usage);
	}
	return value;
}

/** `expected` of an assignee change: a name, or null (nobody) when assigning. A release names somebody. */
function expectedField(source: Record<string, unknown>, releasing: boolean): string | null | undefined {
	const value = source['expected'];
	if (value === undefined || typeof value === 'string' || (value === null && !releasing)) return value;
	throw new RequestError(400, 'expected must be a string when given (null only when assigning)', ASSIGNEE_USAGE);
}

export function registerFieldRoutes(kit: RouteKit): void {
	const { route, open, deliver } = kit;

	/** The change as every other route answers it: the task (never with a `revision`) and what the queue did not get. */
	const answerChange = async (result: TaskChangeResult): Promise<RouteAnswer> => {
		const undelivered = await deliver(result.events);
		return { status: 200, body: { task: result.task, ...undeliveredFields(undelivered) } };
	};

	route('POST', '/tasks/:id/priority', async req => {
		const ctx = open(req);
		const priority = stringField(bodyObject(req.body, PRIORITY_USAGE), 'priority', PRIORITY_USAGE);
		// An empty value is the "None" choice of the picker: the project default applies again (same as `task unset-priority`).
		return answerChange(
			priority === ''
				? await clearTaskPriority(ctx, { id: taskId(req) })
				: await setTaskPriority(ctx, { id: taskId(req), priority })
		);
	});

	route('POST', '/tasks/:id/assignee', async req => {
		const ctx = open(req);
		const body = bodyObject(req.body, ASSIGNEE_USAGE);
		const assignee = stringField(body, 'assignee', ASSIGNEE_USAGE);
		const force = optionalBoolean(body, 'force', ASSIGNEE_USAGE);
		const expected = expectedField(body, assignee === '');
		const options = { id: taskId(req), ...(force === undefined ? {} : { force }) };
		return answerChange(
			assignee === ''
				? await clearTaskAssignee(ctx, { ...options, ...(typeof expected === 'string' ? { expected } : {}) })
				: await setTaskAssignee(ctx, { ...options, assignee, ...(expected === undefined ? {} : { expected }) })
		);
	});
}
