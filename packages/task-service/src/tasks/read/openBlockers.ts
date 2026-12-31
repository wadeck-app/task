import type { TaskServiceContext } from '../../context/context.js';

/**
 * The ids of the open tasks that block `id` (a `blockedBy` link whose target is not in a terminal status). The one rule behind
 * `task next` (skips a blocked candidate) and `task list --actionable` (leaves it out).
 */
export async function openBlockerIds(ctx: TaskServiceContext, id: string): Promise<string[]> {
	const isTerminal = (status: string): boolean => ctx.config.terminalStatuses.includes(status);
	return (await ctx.store.getOpenBlockers(id, isTerminal)).map(blocker => blocker.id);
}
