// The names of the breadcrumb (manifest `crumb`): without them the shell shows the value of the address ("Project 3439d44b").
//
// Read at each page change, so cheap. A failure is a plain HTTP failure (never `inlineErrors`): the shell then keeps the value
// of the address and says why in the console.
import { withTaskKey } from '@wadeck-app/task-service';

import { openProject, projectName } from '../projects/projects.js';
import { taskId } from './routeKit.js';
import type { RouteKit } from './routeKit.js';

export function registerCrumbRoutes(kit: RouteKit): void {
	const { route } = kit;

	route('GET', '/tasks/p/:project/name', req => ({
		status: 200,
		body: { name: projectName(req.params?.['project'] ?? '') },
	}));

	// `taskKey` is KEY-n in a keyed project, else the id.
	route('GET', '/tasks/p/:project/:id/key', async req => {
		const ctx = openProject(req.params?.['project'] ?? '');
		return { status: 200, body: { taskKey: withTaskKey(ctx, await ctx.store.resolve(taskId(req))).taskKey } };
	});
}
