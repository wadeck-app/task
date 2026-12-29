// Routes of the project task types and of the (previewed, confirmed) deletion of tasks.
import {
	addType,
	executeDelete,
	listTypes,
	PartialDeleteError,
	planDelete,
	removeType,
} from '@wadeck-app/task-service';
import type { ExecuteDeleteResult } from '@wadeck-app/task-service';

import { readAcrossProjects } from '../projects/acrossProjects.js';
import { allTypesBody } from '../views/allProjectsViews.js';
import { deleteFields, deleteInput, keyedPlan, outcomeBody, planBody } from '../http/deleteRequest.js';
import { RequestError } from '../http/errors.js';
import { allProjectsFlag, BLANK_ANSWER, bodyObject, isBlankRequest, requiredString } from '../http/request.js';
import { typesBody } from '../views/taskViews.js';
import { undeliveredFields } from '../http/undelivered.js';
import type { RouteKit } from './routeKit.js';
import type { ViewAnswer } from '../http/viewAnswer.js';

const TYPE_NAME_USAGE = 'Send a JSON body { "name": string }.';

export type TypesResponse = ViewAnswer<ReturnType<typeof typesBody> | ReturnType<typeof allTypesBody>>;

export function registerTypeRoutes(kit: RouteKit): void {
	const { route, open } = kit;

	route('GET', '/types', async req => {
		if (isBlankRequest(req.query)) return BLANK_ANSWER;
		if (allProjectsFlag(req.query, 'the types')) {
			return { status: 200, body: allTypesBody(await readAcrossProjects(ctx => listTypes(ctx))) };
		}
		const ctx = open(req);
		return { status: 200, body: typesBody(ctx.project, listTypes(ctx)) };
	});

	route('POST', '/types', req => {
		const ctx = open(req);
		const body = bodyObject(req.body, TYPE_NAME_USAGE);
		addType(ctx, { name: requiredString(body, 'name', TYPE_NAME_USAGE) });
		// ctx.config is a snapshot: reopen the project to answer the list as saved.
		const saved = open(req);
		return { status: 200, body: typesBody(saved.project, listTypes(saved)) };
	});

	route('DELETE', '/types/:name', req => {
		const ctx = open(req);
		const name = req.params?.['name'] ?? '';
		const configured = listTypes(ctx);
		// removeType is a silent no-op for a type that is not there: a typo must not read as a success.
		if (!configured.includes(name)) {
			throw new RequestError(
				404,
				`type "${name}" is not configured in this project`,
				configured.length === 0
					? 'No type is configured; nothing to remove.'
					: `Configured types: ${configured.join(', ')}.`
			);
		}
		removeType(ctx, { name });
		const saved = open(req);
		return { status: 200, body: typesBody(saved.project, listTypes(saved)) };
	});
}

// Deleting tasks is irreversible: the host asks the user for the PIN (app-core-cli >= 2026.11.20-209), so a script that reaches the module
// port cannot do it with the confirmation flag alone. The preview route stays open.
const SENSITIVE = { effect: 'sensitive' } as const;

export function registerDeleteRoutes(kit: RouteKit): void {
	const { route, open, deliver } = kit;

	// REST: the preview is a plan resource computed from a selection (nothing is stored and nothing is deleted), the deletion is
	// DELETE on the collection. The preview is a POST because the shell's forms send their fields as a body.
	route('POST', '/tasks/deletion-plans', async req => {
		const ctx = open(req);
		const fields = deleteFields(req);
		const plan = await planDelete(ctx, deleteInput(fields));
		return { status: 200, body: planBody(ctx.project, keyedPlan(ctx, plan), fields) };
	});

	route(
		'DELETE',
		'/tasks',
		async req => {
			const ctx = open(req);
			const body = deleteFields(req);
			const plan = await planDelete(ctx, deleteInput(body));
			// Deletion is irreversible: only an explicit boolean true goes through; otherwise the preview is the answer.
			if (body['confirm'] !== true) {
				throw new RequestError(
					400,
					'confirm must be true to delete: nothing was deleted',
					'Review "plan", then resend the same body with "confirm": true.',
					{ plan: planBody(ctx.project, keyedPlan(ctx, plan), body) }
				);
			}
			let result: ExecuteDeleteResult;
			try {
				result = await executeDelete(ctx, plan);
			} catch (error) {
				if (!(error instanceof PartialDeleteError)) throw error;
				// The tasks deleted before the failure are gone: their events are delivered, and the 5xx says what happened.
				const undelivered = await deliver(error.events);
				throw new RequestError(500, error.message, error.hint, {
					deletedCount: error.deletedCount,
					plannedCount: error.plannedCount,
					partial: true,
					...undeliveredFields(undelivered),
				});
			}
			const { deletedCount, events } = result;
			const undelivered = await deliver(events);
			return {
				status: 200,
				body: { ...outcomeBody(ctx.project, plan, deletedCount), ...undeliveredFields(undelivered) },
			};
		},
		SENSITIVE
	);
}
