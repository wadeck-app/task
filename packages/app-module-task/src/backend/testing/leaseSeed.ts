// A lease is only taken by a worker (the CLI): the module has no route for it, so route tests seed it through the service.
import { claimTask, openResolvedProject, resolveProjectReference } from '@wadeck-app/task-service';

export async function seedLease(project: string, id: string, claimedBy: string, leaseMinutes = 30): Promise<void> {
	const ctx = openResolvedProject(resolveProjectReference(project, process.env));
	await claimTask(ctx, { id, claimedBy, leaseMinutes });
	await ctx.dispose?.();
}
