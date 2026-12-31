// Creates the instance of a resolved storage: the one place that hands a meta-plugin the storages
// its options hold (`openStorage`), and that releases what it opened when the instance is disposed. Used by the context of a project
// and by `task storage check`, so both open a storage the same way.
import * as path from 'node:path';

import { createTaskCopier } from '../migrate/run/taskCopier.js';
import { createInstance } from '../plugin-host/index.js';
import type {
	CopySide,
	OpenStorageOptions,
	ProjectFacts,
	StorageContext,
	StorageInstance,
	TransportContext,
} from '../plugins/kinds.js';
import { subStorageViews } from './storageResolve.js';
import type { ResolvedStorage } from './storageResolve.js';

/** What the host adds to a context: the sub-storages. The caller gives the rest. */
export type BaseStorageContext = Omit<StorageContext, 'openStorage' | 'subStorages' | 'copyTasks' | 'openTransport'> & {
	/** How a transport opens a project of this machine (the host's own way of opening one). */
	openPeer: TransportContext['openPeer'];
};

/** What the project's config says that the copy of a task has to agree with (both sides of a meta-plugin share it). */
function factsOf(base: BaseStorageContext): ProjectFacts {
	return {
		statuses: base.statuses,
		types: base.types,
		...(base.priorities === undefined ? {} : { priorities: [...base.priorities] }),
	};
}

interface SubOpener {
	open: (slot: string, options?: OpenStorageOptions) => Promise<StorageInstance>;
	/** Disposes every instance opened, in the order they were opened; every one is tried, a failure is reported once all were. */
	disposeAll: () => Promise<void>;
}

/** The folder of a sub-storage under the project data folder: relative, and never leaving it. */
function subDataDir(dataDir: string, subdir: string | undefined): string {
	if (subdir === undefined) return dataDir;
	const resolved = path.resolve(dataDir, subdir);
	const relative = path.relative(dataDir, resolved);
	if (
		subdir === '' ||
		path.isAbsolute(subdir) ||
		relative === '' ||
		relative.startsWith('..') ||
		path.isAbsolute(relative)
	) {
		throw new Error(
			`the data folder of a sub-storage must be a folder inside the project data folder, found "${subdir}"`
		);
	}
	return resolved;
}

function subOpener(resolvedStorage: ResolvedStorage, base: BaseStorageContext): SubOpener | undefined {
	const subs = resolvedStorage.subs;
	if (subs === undefined) return undefined;
	const opened = new Map<string, Promise<StorageInstance>>();
	const open = (slot: string, options: OpenStorageOptions = {}): Promise<StorageInstance> => {
		const sub = subs[slot];
		if (sub === undefined) {
			return Promise.reject(
				new Error(
					`storage slot "${slot}" is not an option of this storage that holds a storage (available: ${Object.keys(subs).join(', ')})`
				)
			);
		}
		const key = `${slot}\u0000${options.dataSubdir ?? ''}`;
		const known = opened.get(key);
		if (known !== undefined) return known;
		const dataDir = subDataDir(base.dataDir, options.dataSubdir);
		const created = createStorageInstance(sub, {
			...base,
			// The block as written under the slot, not the project's: its fidelity, fills and options.
			fidelity: sub.fidelity,
			fills: sub.fills,
			dataDir,
			tasksDir: path.join(dataDir, 'tasks'),
		});
		opened.set(key, created);
		return created;
	};
	const disposeAll = async (): Promise<void> => {
		const failures: string[] = [];
		for (const [key, pending] of opened) {
			const slot = key.split('\u0000')[0]!;
			try {
				await (await pending).dispose();
			} catch (error) {
				failures.push(
					`could not release the storage "${slot}": ${error instanceof Error ? error.message : String(error)}`
				);
			}
		}
		if (failures.length > 0) throw new Error(failures.join('; '));
	};
	return { open, disposeAll };
}

/** The transport of a storage that uses one: created at the first call, released with the instance. */
function transportOpener(resolvedStorage: ResolvedStorage, openPeer: TransportContext['openPeer']) {
	const resolved = resolvedStorage.transport;
	if (resolved === undefined) return undefined;
	let opened: ReturnType<typeof create> | undefined;
	const create = () => createInstance(resolved, { openPeer, now: () => new Date() });
	return {
		open: () => (opened ??= create()),
		disposeAll: async (): Promise<void> => {
			if (opened !== undefined) await (await opened).dispose();
		},
	};
}

/**
 * Creates the instance of `storage` and, when its plugin holds storages, `openStorage`: each block is created
 * when first asked for and released with the instance (after it). A creation that fails releases what it had opened.
 */
export async function createStorageInstance(
	resolvedStorage: ResolvedStorage,
	base: BaseStorageContext
): Promise<StorageInstance> {
	const subs = subOpener(resolvedStorage, base);
	const transport = transportOpener(resolvedStorage, base.openPeer);
	const { openPeer: _openPeer, ...context } = base;
	const views = subs === undefined ? undefined : subStorageViews(resolvedStorage);
	const copyTasks =
		views === undefined
			? undefined
			: (from: CopySide, to: CopySide) => {
					const facts = factsOf(base);
					const traitsOf = (slot: string) => {
						const view = views[slot];
						if (view === undefined) {
							throw new Error(
								`storage slot "${slot}" is not an option of this storage that holds a storage (available: ${Object.keys(views).join(', ')})`
							);
						}
						return view.traits(facts);
					};
					return createTaskCopier({
						project: {
							id: base.project.id ?? base.project.name,
							name: base.project.name,
							...(base.project.path === undefined ? {} : { path: base.project.path }),
						},
						facts,
						from: { backend: from.backend, traits: traitsOf(from.slot) },
						to: { backend: to.backend, traits: traitsOf(to.slot) },
					});
				};
	let instance: StorageInstance;
	try {
		instance = await createInstance(resolvedStorage, {
			...context,
			...(transport === undefined ? {} : { openTransport: transport.open }),
			...(subs === undefined || views === undefined || copyTasks === undefined
				? {}
				: { openStorage: subs.open, subStorages: views, copyTasks }),
		});
	} catch (error) {
		for (const held of [subs, transport]) await held?.disposeAll().catch(() => undefined);
		throw error;
	}
	const held = [subs, transport].filter(opener => opener !== undefined);
	if (held.length === 0) return instance;
	const own = instance.dispose.bind(instance);
	let disposal: Promise<void> | undefined;
	const releaseAll = async (): Promise<void> => {
		const errors: Error[] = [];
		for (const release of [own, ...held.map(opener => opener.disposeAll)]) {
			try {
				await release();
			} catch (error) {
				errors.push(error instanceof Error ? error : new Error(String(error)));
			}
		}
		if (errors.length === 1) throw errors[0];
		if (errors.length > 1) throw new AggregateError(errors, errors.map(error => error.message).join('; '));
	};
	// Once, whatever the number of calls (the host disposes per command and at teardown).
	Object.defineProperty(instance, 'dispose', { value: () => (disposal ??= releaseAll()), configurable: true });
	return instance;
}
