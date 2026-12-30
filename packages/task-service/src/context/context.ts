import type { TaskBackend, TaskResolvedConfig } from '@wadeck-app/task-core';

import type { TaskProjectEnv } from '../events/events.js';
import type { CheckLine, ReadNotice, StorageInstance, TaskPluginRegistry, WriteReceipt } from '../plugins/kinds.js';
import type { SharedConfig } from '../projects/projectConfig.js';
import type { ResolvedStorage } from '../storage/storageResolve.js';
import type { TaskStorage } from '../projects/storage.js';

/** Everything an operation needs: the storage, the resolved project config and the project identity. */
export interface TaskServiceContext {
	/**
	 * The task backend of the project (the async port). The field keeps its historical name `store`: callers read
	 * `ctx.store`, and renaming it would touch every use case and test for nothing.
	 */
	store: TaskBackend;
	config: TaskResolvedConfig;
	/** Where the data and the config live (the shared registry): `type add|remove` writes the own config file from it. */
	storage: TaskStorage;
	/**
	 * `id` is the id in the shared project registry (always set by the resolution; tests may leave it out).
	 * `key` is the project key of the registry (`TASK`): with it, `TASK-12` names a task of a LOCAL project (see `withKeyResolution`).
	 * `path` is the main path of the project; absent for a virtual project (no folder).
	 */
	project: { id?: string; name: string; key?: string; path?: string };
	/**
	 * The storage the project's config selects (plugin, options, fills, fidelity). Set by `openTaskContext`; a hand-built
	 * context (tests) may leave it out.
	 */
	resolvedStorage?: ResolvedStorage;
	/**
	 * Releases what the backend holds (a connection, a cache); creates nothing. Callers that open a context for a command or a
	 * request call it once at the end; safe to call twice. Absent on a hand-built context.
	 */
	dispose?: () => Promise<void>;
	/**
	 * What the reads since the last call want the user to know (cache served after a failure, something left out): the CLI prints
	 * them as warnings, the module adds them to its answers. Forgets them; empty for the local store and on a hand-built context.
	 */
	takeNotices?: () => ReadNotice[];
	/** Deprecated keys found while reading the config (each with file and fix). Absent on a hand-built context. */
	configDeprecations?: readonly string[];
	/** The shareable config as read when the context was opened. Absent on a hand-built context. */
	shareableConfig?: SharedConfig;
	/** Writes are sent to other machines: they publish the events and dedupe keyed creates. */
	submitsWrites?: boolean;
	/** The distributed writes applied since the last call. */
	takeReceipts?: () => WriteReceipt[];
	/** What the storage warns about now; empty for a storage with nothing to watch. */
	liveWarnings?: () => Promise<CheckLine[]>;
	/**
	 * The storage instance behind `store` (created now when no call did yet): for the commands that need more than the port, such as
	 * the start of a migration. Absent on a hand-built context.
	 */
	openStorageInstance?: () => Promise<StorageInstance>;
	/**
	 * The plugin registry the project was opened with (orderings are looked up in it). Absent on a hand-built context: the built-ins.
	 */
	registry?: TaskPluginRegistry;
	/**
	 * Opens the same project again with every read answered by the system itself, never from a cache (`fresh` list). The caller
	 * disposes the answer; its read notices reach `takeNotices` of this context when it is disposed. Absent on a hand-built context.
	 */
	openFresh?: () => TaskServiceContext;
}

/**
 * The `taskProjectId` (registered projects only), `taskProjectName` and `taskProjectPath` (absent for a virtual project, whose
 * events cannot be delivered: the queue has no directory to look from) fields appended to every event payload.
 */
export function projectEnv(ctx: TaskServiceContext): TaskProjectEnv {
	return {
		...(ctx.project.id === undefined ? {} : { taskProjectId: ctx.project.id }),
		taskProjectName: ctx.project.name,
		...(ctx.project.path === undefined ? {} : { taskProjectPath: ctx.project.path }),
	};
}
