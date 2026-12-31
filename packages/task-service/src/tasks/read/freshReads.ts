import type { TaskServiceContext } from '../../context/context.js';
import { storedKindOf } from '../../context/keyResolution.js';

/**
 * Runs `read` on a context whose reads all come from the system itself (the `freshReads` of the storage context, the mechanism
 * `task migrate` uses), for this call only: the context given is untouched. The local backend reads its own files, so `read` runs
 * on the context as it is. Any other storage is reopened: github and gitlab skip their read cache, `remote` hands the request to
 * its peer (the envelope carries it).
 */
export async function withFreshReads<T>(
	ctx: TaskServiceContext,
	fresh: boolean | undefined,
	read: (ctx: TaskServiceContext) => Promise<T>
): Promise<T> {
	if (fresh !== true || storedKindOf(ctx.store) === 'local') return read(ctx);
	if (ctx.openFresh === undefined) {
		throw new Error(
			`fresh reads were asked for on a ${ctx.store.kind} project, but this context cannot reopen the project without its cache (it was not built by openTaskContext)`
		);
	}
	const freshCtx = ctx.openFresh();
	try {
		return await read(freshCtx);
	} finally {
		await freshCtx.dispose?.();
	}
}
