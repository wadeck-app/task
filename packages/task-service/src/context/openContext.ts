import { writeFileAtomic } from '@wadeck-app/project-sdk';
import type { CreateTaskInput } from '@wadeck-app/task-core';

import type { TaskServiceContext } from './context.js';
import { withKeyResolution, withStorageFacts } from './keyResolution.js';
import { dataKindOf, peerHolder } from './taskHolder.js';
import { createLazyBackend } from './lazyBackend.js';
import { fingerprintOf } from '../idempotency/idempotentCreate.js';
import { IdempotencyJournal } from '../idempotency/idempotencyJournal.js';
import { createBuiltinRegistry } from '../plugins/builtinPlugins.js';
import type { Delivery, ReadNotice, TaskPluginRegistry, TransportContext } from '../plugins/kinds.js';
import { loadProjectSetup, projectFactsOf } from '../projects/projectConfig.js';
import type { OwnLayerOverride } from '../projects/projectConfig.js';
import { resolveProjectReference } from '../projects/resolveProject.js';
import type { ResolvedProject } from '../projects/resolveProject.js';
import { createStorageInstance } from '../storage/storageInstance.js';
import { taskLogWriter } from '../storage/storageLog.js';
import { subStorageViews } from '../storage/storageResolve.js';
import { tasksDirOf } from '../projects/storage.js';
import type { TaskStorage } from '../projects/storage.js';

export interface OpenTaskContextInput {
	/** Storage of a project of the shared registry (from `resolveProject` / `listKnownProjects`): its data folder and config layers. */
	storage: TaskStorage;
	/** Global config directory (global hooks and defaults). Default: the config loader's own default. */
	globalConfigDir?: string;
	/**
	 * Identity: `id` is the id in the shared project registry, `path` its main path (leave it out for a virtual project).
	 * `name` is required. `key` is the registry project key: with it a LOCAL project also takes `<KEY>-<n>` as a task reference.
	 */
	project: { id?: string; name: string; key?: string; path?: string };
	/** The plugin registry the storage is looked up in. Default: the built-ins (tests inject their own). */
	registry?: TaskPluginRegistry;
	/** The environment plugins read tokens from. Default: `process.env`. */
	env?: NodeJS.ProcessEnv;
	/** Every read comes from the system itself, never from a cache (the source of a migration). Default: the plugin's own policy. */
	freshReads?: boolean;
	/** Keep the response caches of the storage in memory: nothing is written under the data folder (a dry run). Default: the plugin's own place. */
	memoryCache?: boolean;
	/**
	 * Use this layer instead of the project's own config file (nothing is written): the project as it will be once the file is replaced
	 * (`task migrate --in-place`). Statuses, types and storage then come from it; the parent layers stay the project's.
	 */
	ownLayer?: OwnLayerOverride;
	/** The projects an operation already went through to reach this one (the peer of a `remote` storage). */
	route?: readonly string[];
	/** The marker of the envelope the operation arrived in. */
	delivery?: Delivery;
	/** False: a distributed write is handed over and not waited for (`--no-wait`). Default true. */
	wait?: boolean;
	/** Told the id of a distributed write as soon as it was taken. */
	onSubmitted?: (id: string) => void;
	/** See DistributionHost.onWarning. */
	onWarning?: (warning: string) => void;
}

/**
 * How a transport opens a project of this machine: by its registry reference, with whatever storage it is configured with. The same
 * registry, environment and global config as the caller.
 */
export function peerOpener(input: {
	globalConfigDir: string | undefined;
	registry: TaskPluginRegistry;
	env: NodeJS.ProcessEnv | undefined;
}): TransportContext['openPeer'] {
	const { globalConfigDir, registry, env = process.env } = input;
	return async (peer, options) => {
		const ctx = openResolvedProject(resolveProjectReference(peer, env), globalConfigDir, {
			registry,
			env,
			...options,
		});
		return {
			backend: ctx.store,
			opened: async () => {
				const instance = await ctx.openStorageInstance!();
				await instance.ready?.();
				return instance.backend;
			},
			settings: () => {
				const { statuses, types, priorities = [] } = projectFactsOf(ctx.config);
				return {
					statuses: statuses.map(({ name, terminal, default: initial }) => ({
						name,
						terminal,
						default: initial,
					})),
					types,
					priorities,
				};
			},
			takeNotices: () => ctx.takeNotices?.() ?? [],
			dispose: async () => ctx.dispose?.(),
		};
	};
}

/** Task files are written whole or not at all (temp file, fsync, rename): a crash never leaves half a task. */
function writeAtomically(file: string, content: string): void {
	writeFileAtomic(file, content);
}

/**
 * Builds the context of a project: its resolved config, its storage and its task backend (`ctx.store`), and its identity.
 * The storage comes from the project's own `storage` section (the local file backend when there is none, silently); the
 * backend is created by its plugin at its first call, so construction is synchronous and cheap (nothing is read or created).
 * An invalid config file, a storage section the plugin refuses, or a declared type with no plugin throws a ConfigSchemaError
 * naming the file and the key, never defaults and never the local backend.
 */
export function openTaskContext(input: OpenTaskContextInput): TaskServiceContext {
	const { storage } = input;
	const { id, name, key: projectKey, path: projectPath } = input.project;
	const registry = input.registry ?? createBuiltinRegistry();
	const { config, resolvedStorage, shared, deprecations } = loadProjectSetup(storage, {
		globalConfigDir: input.globalConfigDir,
		registry,
		...(input.ownLayer === undefined ? {} : { ownLayer: input.ownLayer }),
	});
	const project = {
		...(id === undefined ? {} : { id }),
		name,
		...(projectPath === undefined ? {} : { path: projectPath }),
	};
	const facts = projectFactsOf(config);
	// An operation that is already an application is written here, never sent again.
	const submitsWrites = resolvedStorage.plugin.submitsWrites === true && input.delivery !== 'application';
	const distribution = {
		wait: input.wait !== false,
		...(input.onSubmitted === undefined ? {} : { onSubmitted: input.onSubmitted }),
		...(input.onWarning === undefined ? {} : { onWarning: input.onWarning }),
		configHash: () => shared.hash,
		findKeyedTask: (key: string) => new IdempotencyJournal({ dataDir: storage.dataDir }).taskOf(key),
		checkKeyedCreate: (key: string, create: CreateTaskInput) =>
			new IdempotencyJournal({ dataDir: storage.dataDir }).check(key, fingerprintOf(create, create.requester)),
	};
	const lazy = createLazyBackend(
		resolvedStorage.plugin,
		() =>
			createStorageInstance(resolvedStorage, {
				source: resolvedStorage.source,
				statuses: facts.statuses,
				types: facts.types,
				priorities: config.priorities,
				project: { ...project, ...(projectKey === undefined ? {} : { key: projectKey }) },
				tasksDir: tasksDirOf(storage),
				dataDir: storage.dataDir,
				writeFile: writeAtomically,
				env: input.env ?? process.env,
				fidelity: resolvedStorage.fidelity,
				fills: resolvedStorage.fills,
				log: taskLogWriter(),
				distribution,
				openPeer: peerOpener({ globalConfigDir: input.globalConfigDir, registry, env: input.env }),
				...(input.route === undefined ? {} : { route: input.route }),
				...(input.delivery === undefined ? {} : { delivery: input.delivery }),
				...(input.freshReads === true ? { freshReads: true } : {}),
				...(input.memoryCache === true ? { memoryCache: true } : {}),
			}),
		resolvedStorage.plugin.capabilitiesFor?.(
			resolvedStorage.fills,
			resolvedStorage.options,
			subStorageViews(resolvedStorage)
		) ?? resolvedStorage.plugin.capabilities
	);
	// A storage that only delivers the writes keeps its tasks in the storage it wraps: that one says what a KEY-n is.
	const storedKind = resolvedStorage.plugin.submitsWrites === true ? dataKindOf(resolvedStorage) : undefined;
	// A `remote` project names its tasks as the peer does; looked up at the first name asked for.
	const lookup = { globalConfigDir: input.globalConfigDir, registry, env: input.env ?? process.env };
	let found: { holder: ReturnType<typeof peerHolder> } | undefined;
	const holder =
		resolvedStorage.plugin.holderPeer?.(resolvedStorage.options) === undefined
			? undefined
			: () => (found ??= { holder: peerHolder(resolvedStorage, lookup) }).holder;
	// Notices of the fresh contexts opened for one call: kept here until the caller asks, so a stale answer is never lost with them.
	const forwarded: ReadNotice[] = [];
	return {
		store: withStorageFacts(withKeyResolution(lazy.backend, projectKey, name, storedKind), {
			...(storedKind === undefined ? {} : { storedKind }),
			...(holder === undefined ? {} : { holder }),
		}),
		config,
		storage,
		project: { ...project, ...(projectKey === undefined ? {} : { key: projectKey }) },
		resolvedStorage,
		registry,
		shareableConfig: shared,
		configDeprecations: deprecations,
		...(submitsWrites ? { submitsWrites: true } : {}),
		takeReceipts: () => lazy.opened()?.takeReceipts?.() ?? [],
		liveWarnings: async () => (await lazy.opened()?.liveWarnings?.()) ?? [],
		dispose: lazy.dispose,
		openStorageInstance: lazy.instance,
		takeNotices: () => [...forwarded.splice(0), ...(lazy.opened()?.takeNotices?.() ?? [])],
		openFresh: () => {
			const fresh = openTaskContext({ ...input, registry, freshReads: true });
			return {
				...fresh,
				dispose: async () => {
					forwarded.push(...(fresh.takeNotices?.() ?? []));
					await fresh.dispose?.();
				},
			};
		},
	};
}

/**
 * Opens the context of a project found by `resolveProject` (its storage, id, name and path). `extra` carries what only a caller with
 * special needs sets (tests: the environment tokens are read from; a migration: fresh reads).
 */
export function openResolvedProject(
	resolved: ResolvedProject,
	globalConfigDir?: string,
	extra: Pick<
		OpenTaskContextInput,
		| 'env'
		| 'registry'
		| 'freshReads'
		| 'memoryCache'
		| 'ownLayer'
		| 'route'
		| 'delivery'
		| 'wait'
		| 'onSubmitted'
		| 'onWarning'
	> = {}
): TaskServiceContext {
	return openTaskContext({
		storage: resolved.storage,
		globalConfigDir,
		project: {
			id: resolved.id,
			name: resolved.name,
			...(resolved.key === undefined ? {} : { key: resolved.key }),
			path: resolved.path,
		},
		...extra,
	});
}
