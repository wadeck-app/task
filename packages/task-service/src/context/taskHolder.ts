// Which project holds the tasks of a `remote` one, as far as this machine can tell: its storage kind and key name them.
import type { TaskHolder } from './keyResolution.js';
import { HOP_LIMIT } from '../plugins/kinds.js';
import type { TaskPluginRegistry } from '../plugins/kinds.js';
import { loadProjectSetup } from '../projects/projectConfig.js';
import { resolveProjectReference } from '../projects/resolveProject.js';
import { subStorageViews } from '../storage/storageResolve.js';
import type { ResolvedStorage } from '../storage/storageResolve.js';

/** The kind of the storage that keeps the data: the wrapped one for a storage that only delivers the writes. */
export function dataKindOf(storage: ResolvedStorage): string | undefined {
	return storage.plugin.submitsWrites === true ? subStorageViews(storage)['storage']?.kind : storage.plugin.backendKind;
}

/**
 * Follows the peers of `storage` (the `local` transport: projects of this machine). Undefined when a peer cannot be read: the
 * tasks then keep their ids, and every operation on the project fails with the reason.
 */
export function peerHolder(
	storage: ResolvedStorage,
	lookup: { globalConfigDir: string | undefined; registry: TaskPluginRegistry; env: NodeJS.ProcessEnv }
): TaskHolder | undefined {
	let current = storage;
	let key: string | undefined;
	for (let hop = 0; hop < HOP_LIMIT; hop++) {
		const peer = current.plugin.holderPeer?.(current.options);
		if (peer === undefined) break;
		try {
			const next = resolveProjectReference(peer, lookup.env);
			current = loadProjectSetup(next.storage, {
				globalConfigDir: lookup.globalConfigDir,
				registry: lookup.registry,
			}).resolvedStorage;
			key = next.key;
		} catch {
			return undefined;
		}
	}
	const kind = dataKindOf(current);
	return current === storage || kind === undefined ? undefined : { kind, ...(key === undefined ? {} : { key }) };
}
