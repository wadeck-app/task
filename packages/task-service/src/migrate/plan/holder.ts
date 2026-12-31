// What `task migrate` has to know about a side that holds no task itself (`remote`): which project of this machine really holds them,
// and what its storage can do.
import type { TaskServiceContext } from '../../context/context.js';
import { HOP_LIMIT } from '../../plugins/kinds.js';
import type { TaskPluginRegistry } from '../../plugins/kinds.js';
import { loadProjectSetup } from '../../projects/projectConfig.js';
import { resolveProjectReference } from '../../projects/resolveProject.js';
import { subStorageViews } from '../../storage/storageResolve.js';
import type { ResolvedStorage } from '../../storage/storageResolve.js';
import { MigrationRefusedError } from '../migrateErrors.js';

interface Holder {
	id: string;
	name: string;
	/** `locationOf` of the holder's storage (a forge repository two projects can share). */
	location: string | undefined;
	/** The side holds nothing itself: another project does. */
	delegated: boolean;
}

export interface HolderLookup {
	globalConfigDir: string | undefined;
	registry: TaskPluginRegistry | undefined;
	env: NodeJS.ProcessEnv | undefined;
}

/** Follows the peers of a side. A peer that cannot be resolved ends the walk: opening the side then says why. */
function holderOf(ctx: TaskServiceContext, project: { id: string; name: string }, lookup: HolderLookup): Holder {
	let storage: ResolvedStorage = ctx.resolvedStorage!;
	let holder = { id: project.id, name: project.name };
	let delegated = false;
	for (let hop = 0; hop < HOP_LIMIT; hop++) {
		const peer = storage.plugin.holderPeer?.(storage.options);
		if (peer === undefined) break;
		delegated = true;
		try {
			const next = resolveProjectReference(peer, lookup.env ?? process.env);
			storage = loadProjectSetup(next.storage, {
				globalConfigDir: lookup.globalConfigDir,
				...(lookup.registry === undefined ? {} : { registry: lookup.registry }),
			}).resolvedStorage;
			holder = { id: next.id, name: next.name };
		} catch {
			break;
		}
	}
	return { ...holder, delegated, location: storage.plugin.locationOf?.(storage.options, subStorageViews(storage)) };
}

/** Refuses a migration between two sides of which one only points at where the other's tasks are: it would copy them onto themselves. */
export function assertDifferentHolders(
	source: TaskServiceContext,
	target: TaskServiceContext,
	projects: { from: { id: string; name: string }; to: { id: string; name: string } },
	lookup: HolderLookup
): void {
	const from = holderOf(source, projects.from, lookup);
	const to = holderOf(target, projects.to, lookup);
	if (!from.delegated && !to.delegated) return;
	if (from.id !== to.id && (from.location === undefined || from.location !== to.location)) return;
	throw new MigrationRefusedError(
		`the source (${projects.from.name}) and the target (${projects.to.name}) keep their tasks in the same project "${from.name}"`,
		`There is nothing to move: a remote storage holds no task. Migrate between projects whose tasks are kept apart, or change storage.options.peer.`
	);
}

/**
 * Opens a side whose capabilities are only known from its instance, so that the plan is built on what it can really do. Any other
 * storage is left closed (opening some writes).
 */
export async function settleCapabilities(ctx: TaskServiceContext): Promise<void> {
	if (ctx.resolvedStorage?.plugin.usesTransport !== true) return;
	const instance = await ctx.openStorageInstance!();
	await instance.ready?.();
}

/** A project whose writes are sent to every machine cannot be a side: a migration writes this machine's copy only. */
export function assertNotDistributed(...contexts: TaskServiceContext[]): void {
	const found = contexts.find(ctx => ctx.submitsWrites === true);
	if (found === undefined) return;
	throw new MigrationRefusedError(
		`the storage of project ${found.project.name} is ${found.resolvedStorage?.type}: task migrate does not take a distributed side`,
		'On every machine, set the storage section of the project back to the wrapped one, migrate, then wrap the new storage again.'
	);
}
