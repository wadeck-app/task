// `task config sync`: send the shareable config of this node so that every node holds the same.
import { UnsupportedByBackendError } from '@wadeck-app/task-core';

import type { TaskServiceContext } from '../context/context.js';

export async function syncConfig(ctx: TaskServiceContext): Promise<{ sent: string[] }> {
	if (ctx.submitsWrites !== true || ctx.shareableConfig === undefined) {
		throw new UnsupportedByBackendError(
			ctx.store.kind,
			'config sync',
			'writes',
			`The ${ctx.store.kind} storage sends nothing to other machines: "task config sync" is for a project whose storage is allowlist-distribute.`
		);
	}
	const { values } = ctx.shareableConfig;
	await ctx.store.syncConfig!(values);
	return { sent: Object.keys(values) };
}
