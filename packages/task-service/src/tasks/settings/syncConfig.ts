// `task config sync`: send the shareable config of this node so that every node holds the same.
import { TaskConflictError, UnsupportedByBackendError } from '@wadeck-app/task-core';

import { describeOrphans } from '../../actor/applyConfigSync.js';
import type { TaskServiceContext } from '../../context/context.js';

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
	// Every machine holding the same tasks would refuse it.
	const orphans = describeOrphans(await ctx.store.list(), ctx.config);
	if (orphans !== undefined) throw new TaskConflictError(`config not synced, ${orphans}. Nothing was sent.`);
	await ctx.store.syncConfig!(values);
	return { sent: Object.keys(values) };
}
