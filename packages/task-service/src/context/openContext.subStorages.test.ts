import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { LOCAL_CAPABILITIES } from '@wadeck-app/task-core';
import type { BackendCapabilities } from '@wadeck-app/task-core';

import { openTaskContext } from './openContext.js';
import { createBuiltinRegistry } from '../plugins/builtinPlugins.js';
import type { StorageContext, StorageInstance, StoragePlugin, SubStorageViews } from '../plugins/kinds.js';
import type { TaskStorage } from '../projects/storage.js';

// The runtime side of a meta-plugin: `openStorage(slot)` opens a block the host resolved at load, in a folder of its own when asked,
// and disposes it with the parent. A fake meta-plugin records what it was given; the sub-storages are the real local plugin.
let root: string;

beforeEach(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-service-open-'));
});

afterEach(() => {
	fs.rmSync(root, { recursive: true, force: true });
});

const CONFIG = `storage:
    type: fakemeta
    options:
        current: { type: local }
        new: { type: local }
`;

function storageWith(configYml: string): TaskStorage {
	const configFile = path.join(root, 'config', 'config.yml');
	fs.mkdirSync(path.dirname(configFile), { recursive: true });
	fs.writeFileSync(configFile, configYml, 'utf8');
	return { dataDir: path.join(root, 'data'), configFiles: [configFile] };
}

interface Probe {
	contexts: StorageContext[];
	capabilityViews: SubStorageViews[];
	events: string[];
}

function fakeMeta(probe: Probe, body: (context: StorageContext) => Promise<StorageInstance['backend']>): StoragePlugin {
	return {
		extensionPoint: 'storage',
		backendKind: 'migrating',
		capabilities: LOCAL_CAPABILITIES,
		fillTechniques: {},
		storageSlots: ['current', 'new'],
		validate: () => undefined,
		capabilitiesFor: (_fills, _options, views) => {
			if (views !== undefined) probe.capabilityViews.push(views);
			return { ...LOCAL_CAPABILITIES, meta: false } satisfies BackendCapabilities;
		},
		create: async (_options, context) => {
			probe.contexts.push(context);
			const backend = await body(context);
			return {
				backend,
				describe: () => [],
				check: () => Promise.resolve([]),
				dispose: () => {
					probe.events.push('parent disposed');
					return Promise.resolve();
				},
			};
		},
		describe: () => ({ summary: 'fake meta', options: {}, snippet: '' }),
	};
}

function open(plugin: StoragePlugin, configYml = CONFIG, extra: { freshReads?: boolean } = {}) {
	const registry = createBuiltinRegistry();
	registry.register('plugins.fakemeta.default', plugin, ['fakemeta']);
	return openTaskContext({
		storage: storageWith(configYml),
		globalConfigDir: path.join(root, 'global'),
		project: { name: 'shop', path: root },
		registry,
		...extra,
	});
}

function probe(): Probe {
	return { contexts: [], capabilityViews: [], events: [] };
}

describe('openTaskContext: openStorage for a meta-plugin', () => {
	it('opens the block of a slot as a working storage in the project data folder', async () => {
		const p = probe();
		const ctx = open(
			fakeMeta(p, async context => {
				const current = await context.openStorage!('current');
				await current.backend.create({ title: 'in current', status: 'backlog' });
				return current.backend;
			})
		);

		await ctx.store.list();

		expect(fs.readdirSync(path.join(root, 'data', 'tasks')).length).toBeGreaterThan(0);
		await ctx.dispose?.();
	});

	it('gives a sub-storage a folder of its own when asked: two local sub-storages never share their files', async () => {
		const p = probe();
		const ctx = open(
			fakeMeta(p, async context => {
				const current = await context.openStorage!('current');
				const other = await context.openStorage!('new', { dataSubdir: path.join('migrating', 'new') });
				await other.backend.create({ title: 'in new', status: 'backlog' });
				expect(await current.backend.list()).toEqual([]);
				expect((await other.backend.list()).map(task => task.title)).toEqual(['in new']);
				return current.backend;
			})
		);

		await ctx.store.list();

		expect(fs.existsSync(path.join(root, 'data', 'migrating', 'new', 'tasks'))).toBe(true);
		expect(fs.existsSync(path.join(root, 'data', 'tasks'))).toBe(false);
		await ctx.dispose?.();
	});

	it('answers the same instance for the same slot and folder', async () => {
		const p = probe();
		const ctx = open(
			fakeMeta(p, async context => {
				const first = await context.openStorage!('current');
				const second = await context.openStorage!('current');
				expect(second).toBe(first);
				return first.backend;
			})
		);

		await ctx.store.list();
		await ctx.dispose?.();
	});

	it('disposes what it opened, once, after the instance of the parent', async () => {
		const p = probe();
		const registry = createBuiltinRegistry();
		const local = registry.lookup('local', 'storage');
		registry.register(
			'plugins.tracked.default',
			{
				...local,
				create: async (options: Record<string, unknown>, context: StorageContext) => {
					const instance = await local.create(options, context);
					return {
						...instance,
						dispose: () => {
							p.events.push(
								`sub disposed (${context.dataDir === path.join(root, 'data') ? 'current' : 'new'})`
							);
							return Promise.resolve();
						},
					};
				},
			},
			['tracked']
		);
		registry.register(
			'plugins.fakemeta.default',
			fakeMeta(p, async context => {
				await context.openStorage!('current');
				await context.openStorage!('new', { dataSubdir: 'n' });
				return (await context.openStorage!('current')).backend;
			}),
			['fakemeta']
		);
		const ctx = openTaskContext({
			storage: storageWith(CONFIG.replaceAll('type: local', 'type: tracked')),
			globalConfigDir: path.join(root, 'global'),
			project: { name: 'shop', path: root },
			registry,
		});

		await ctx.store.list();
		await ctx.dispose?.();
		await ctx.dispose?.();

		expect(p.events).toEqual(['parent disposed', 'sub disposed (current)', 'sub disposed (new)']);
	});

	it('refuses a slot the plugin did not declare or the config did not write, naming the slot and what is available', async () => {
		const p = probe();
		const ctx = open(
			fakeMeta(p, async context => {
				await expect(context.openStorage!('nope')).rejects.toThrow(
					'storage slot "nope" is not an option of this storage that holds a storage (available: current)'
				);
				return (await context.openStorage!('current')).backend;
			}),
			'storage:\n    type: fakemeta\n    options:\n        current: { type: local }\n'
		);

		await ctx.store.list();
		await expect(ctx.store.list()).resolves.toEqual([]);
		await ctx.dispose?.();
	});

	it('hands the plugin the views of its sub-storages, and its capabilities come from them', async () => {
		const p = probe();
		const ctx = open(fakeMeta(p, async context => (await context.openStorage!('current')).backend));

		expect(ctx.store.capabilities.meta).toBe(false);
		await ctx.store.list();

		expect(p.capabilityViews[0]?.['current']?.kind).toBe('local');
		expect(p.contexts[0]?.subStorages?.['new']?.slot).toBe('new');
		await ctx.dispose?.();
	});

	it('a sub-storage sees the same file, statuses and options as the project, its own fidelity and fills, and no further openStorage', async () => {
		const p = probe();
		const seen: StorageContext[] = [];
		const registry = createBuiltinRegistry();
		const local = registry.lookup('local', 'storage');
		registry.register(
			'plugins.spy.default',
			{
				...local,
				create: (options: Record<string, unknown>, context: StorageContext) => {
					seen.push(context);
					return local.create(options, context);
				},
			},
			['spy']
		);
		registry.register(
			'plugins.fakemeta.default',
			fakeMeta(p, async context => (await context.openStorage!('current')).backend),
			['fakemeta']
		);
		const ctx = openTaskContext({
			storage: storageWith(
				'storage:\n    type: fakemeta\n    options:\n        current: { type: spy, fidelity: degrade }\n        new: { type: local }\n'
			),
			globalConfigDir: path.join(root, 'global'),
			project: { name: 'shop', path: root },
			registry,
			freshReads: true,
			memoryCache: true,
		});

		await ctx.store.list();

		expect(seen).toHaveLength(1);
		expect(seen[0]).toMatchObject({
			source: p.contexts[0]?.source,
			fidelity: 'degrade',
			freshReads: true,
			memoryCache: true,
			dataDir: path.join(root, 'data'),
		});
		expect(seen[0]?.openStorage).toBeUndefined();
		expect(seen[0]?.subStorages).toBeUndefined();
		await ctx.dispose?.();
	});

	it('a project whose storage holds no storage gets no openStorage', async () => {
		const seen: StorageContext[] = [];
		const registry = createBuiltinRegistry();
		const local = registry.lookup('local', 'storage');
		registry.register(
			'plugins.spy.default',
			{
				...local,
				create: (options: Record<string, unknown>, context: StorageContext) => {
					seen.push(context);
					return local.create(options, context);
				},
			},
			['spy']
		);
		const ctx = openTaskContext({
			storage: storageWith('storage:\n    type: spy\n'),
			globalConfigDir: path.join(root, 'global'),
			project: { name: 'shop', path: root },
			registry,
		});

		await ctx.store.list();

		expect(seen[0]?.openStorage).toBeUndefined();
		await ctx.dispose?.();
	});

	it('every sub-storage is disposed even when one of them fails, and the failure is reported naming it', async () => {
		const p = probe();
		const registry = createBuiltinRegistry();
		const local = registry.lookup('local', 'storage');
		registry.register(
			'plugins.broken.default',
			{
				...local,
				create: async (options: Record<string, unknown>, context: StorageContext) => ({
					...(await local.create(options, context)),
					dispose: () => Promise.reject(new Error('cannot let go')),
				}),
			},
			['broken']
		);
		registry.register(
			'plugins.fakemeta.default',
			fakeMeta(p, async context => {
				await context.openStorage!('new', { dataSubdir: 'n' });
				return (await context.openStorage!('current')).backend;
			}),
			['fakemeta']
		);
		const ctx = openTaskContext({
			storage: storageWith(
				'storage:\n    type: fakemeta\n    options:\n        current: { type: local }\n        new: { type: broken }\n'
			),
			globalConfigDir: path.join(root, 'global'),
			project: { name: 'shop', path: root },
			registry,
		});

		await ctx.store.list();

		await expect(ctx.dispose?.()).rejects.toThrow('could not release the storage "new": cannot let go');
	});
});
