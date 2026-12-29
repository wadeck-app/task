// The backend of a context, created at its first call (design 3A.3: construction stays cheap and synchronous, a remote or forge
// instance connects when it is first needed). `kind` and `capabilities` are answered by the plugin before anything is created.
import { UnsupportedByBackendError } from '@wadeck-app/task-core';
import type { BackendCapabilities, TaskBackend } from '@wadeck-app/task-core';

import type { StorageInstance, StoragePlugin } from '../plugins/kinds.js';

const carriesStamp = (argument: unknown): boolean =>
	typeof argument === 'object' && argument !== null && (argument as { stamp?: unknown }).stamp !== undefined;

export interface LazyBackend {
	backend: TaskBackend;
	/** The instance, once a call created it. */
	opened(): StorageInstance | undefined;
	/** The instance, created now when no call did yet (what a command that needs more than the port asks for). */
	instance(): Promise<StorageInstance>;
	/** Disposes the instance once if it was created; creates nothing. A call after this is refused. */
	dispose(): Promise<void>;
}

export function createLazyBackend(
	plugin: StoragePlugin,
	open: () => Promise<StorageInstance>,
	/** What the backend can do for this project (its fills included); default the static ones of the plugin. */
	capabilities: BackendCapabilities = plugin.capabilities
): LazyBackend {
	let pending: Promise<StorageInstance> | undefined;
	let created: StorageInstance | undefined;
	let disposed = false;
	let disposal: Promise<void> | undefined;

	const instance = (): Promise<StorageInstance> => {
		if (disposed) return Promise.reject(new Error(`the ${plugin.backendKind} backend was already disposed`));
		pending ??= open().then(opened => (created = opened));
		return pending;
	};

	const backend = new Proxy({} as TaskBackend, {
		get(_target, property) {
			if (property === 'kind') return plugin.backendKind;
			// An opened storage may know better than its plugin (remote: the peer decides).
			if (property === 'capabilities') return created?.backend.capabilities ?? capabilities;
			// A symbol or `then` must read as absent: the proxy is awaited and logged like any object.
			if (typeof property === 'symbol' || property === 'then') return undefined;
			return async (...args: unknown[]): Promise<unknown> => {
				// Refused here, for every storage at once: one that does not declare it would silently ignore the stamp.
				if (capabilities.imposedStamps !== true && args.some(carriesStamp)) {
					throw new UnsupportedByBackendError(
						plugin.backendKind,
						`${property} with an imposed id, time and author`,
						'imposedStamps',
						`Use a storage that declares imposedStamps (local) for this project. Nothing was written.`
					);
				}
				const opened = await instance();
				const { backend: real } = opened;
				// A storage that learns its capabilities once opened: the gate above only had the most it could be.
				if (opened.ready !== undefined && args.some(carriesStamp)) {
					await opened.ready();
					if (real.capabilities.imposedStamps !== true) {
						throw new UnsupportedByBackendError(
							plugin.backendKind,
							`${property} with an imposed id, time and author`,
							'imposedStamps',
							`Use a storage that declares imposedStamps (local) for the project that holds the tasks. Nothing was written.`
						);
					}
				}
				const method = (real as unknown as Record<string, unknown>)[property];
				// `prepare` is optional on the port, and the proxy cannot tell before the backend is opened: a backend without it has
				// nothing to prepare.
				if (property === 'prepare' && method === undefined) return undefined;
				if (typeof method !== 'function') {
					throw new TypeError(`the ${plugin.backendKind} backend has no method "${property}"`);
				}
				return (method as (...a: unknown[]) => unknown).apply(real, args);
			};
		},
	});

	return {
		backend,
		opened: () => created,
		instance,
		dispose() {
			if (disposal !== undefined) return disposal;
			disposed = true;
			// A creation still in flight is awaited so its instance is released too.
			disposal = (pending ?? Promise.resolve(undefined)).then(
				opened => opened?.dispose(),
				() => undefined
			);
			return disposal;
		},
	};
}
