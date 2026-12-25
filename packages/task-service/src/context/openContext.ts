import { writeFileAtomic } from '@wadeck-app/project-sdk';

import type { TaskServiceContext } from './context.js';
import { withKeyResolution } from './keyResolution.js';
import { createLazyBackend } from './lazyBackend.js';
import { createBuiltinRegistry } from '../plugins/builtinPlugins.js';
import type { ReadNotice, TaskPluginRegistry } from '../plugins/kinds.js';
import { loadProjectSetup, projectFactsOf } from '../projects/projectConfig.js';
import type { OwnLayerOverride } from '../projects/projectConfig.js';
import type { ResolvedProject } from '../projects/resolveProject.js';
import { createStrategyInstance } from '../strategy/strategyInstance.js';
import { taskLogWriter } from '../strategy/strategyLog.js';
import { subStrategyViews } from '../strategy/strategyResolve.js';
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
	/** The plugin registry the strategy is looked up in. Default: the built-ins (tests inject their own). */
	registry?: TaskPluginRegistry;
	/** The environment plugins read tokens from. Default: `process.env`. */
	env?: NodeJS.ProcessEnv;
	/** Every read comes from the system itself, never from a cache (the source of a migration). Default: the plugin's own policy. */
	freshReads?: boolean;
	/** Keep the response caches of the strategy in memory: nothing is written under the data folder (a dry run). Default: the plugin's own place. */
	memoryCache?: boolean;
	/** The writes must raise no queue event (a migration): a remote strategy asks its server to stay silent. Default: events as usual. */
	suppressEvents?: boolean;
	/**
	 * Use this layer instead of the project's own config file (nothing is written): the project as it will be once the file is replaced
	 * (`task migrate --in-place`). Statuses, types and strategy then come from it; the parent layers stay the project's.
	 */
	ownLayer?: OwnLayerOverride;
	/** The clock of every stamp the local storage writes (an ISO instant). Only the applier of a replicated command sets it: it stamps the time the command carries. Default: the system clock. */
	now?: () => string;
}

/** Task files are written whole or not at all (temp file, fsync, rename): a crash never leaves half a task. */
function writeAtomically(file: string, content: string): void {
	writeFileAtomic(file, content);
}

/**
 * Builds the context of a project: its resolved config, its strategy and its task backend (`ctx.store`), and its identity.
 * The strategy comes from the project's own `strategy` section (the local file backend when there is none, silently); the
 * backend is created by its plugin at its first call, so construction is synchronous and cheap (nothing is read or created).
 * An invalid config file, a strategy section the plugin refuses, or a declared type with no plugin throws a ConfigSchemaError
 * naming the file and the key, never defaults and never the local backend.
 */
export function openTaskContext(input: OpenTaskContextInput): TaskServiceContext {
	const { storage } = input;
	const { id, name, key: projectKey, path: projectPath } = input.project;
	const registry = input.registry ?? createBuiltinRegistry();
	const { config, strategy } = loadProjectSetup(storage, {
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
	const lazy = createLazyBackend(
		strategy.plugin,
		() =>
			createStrategyInstance(strategy, {
				source: strategy.source,
				statuses: facts.statuses,
				types: facts.types,
				priorities: config.priorities,
				project: { ...project, ...(projectKey === undefined ? {} : { key: projectKey }) },
				tasksDir: tasksDirOf(storage),
				dataDir: storage.dataDir,
				writeFile: writeAtomically,
				env: input.env ?? process.env,
				fidelity: strategy.fidelity,
				fills: strategy.fills,
				log: taskLogWriter(),
				...(input.freshReads === true ? { freshReads: true } : {}),
				...(input.memoryCache === true ? { memoryCache: true } : {}),
				...(input.suppressEvents === true ? { suppressEvents: true } : {}),
				...(input.now === undefined ? {} : { now: input.now }),
			}),
		strategy.plugin.capabilitiesFor?.(strategy.fills, strategy.options, subStrategyViews(strategy)) ??
			strategy.plugin.capabilities
	);
	// Notices of the fresh contexts opened for one call: kept here until the caller asks, so a stale answer is never lost with them.
	const forwarded: ReadNotice[] = [];
	return {
		store: withKeyResolution(lazy.backend, projectKey, name),
		config,
		storage,
		project: { ...project, ...(projectKey === undefined ? {} : { key: projectKey }) },
		strategy,
		registry,
		dispose: lazy.dispose,
		openStrategyInstance: lazy.instance,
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
		'env' | 'registry' | 'freshReads' | 'memoryCache' | 'suppressEvents' | 'ownLayer' | 'now'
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
