// The storage `allowlist-distribute`: a wrapper over any storage chain (`options.storage`). The commands read the wrapped storage and
// send each write to every node; each node's actor applies it on its own wrapped storage.
import type { StorageContext, StorageInstance, StoragePlugin } from '../kinds.js';
import type { DistributionClient } from './client.js';
import { DistributeBackend, distributedCapabilities } from './DistributeBackend.js';

export const DISTRIBUTE_TYPE = 'allowlist-distribute';
export const DISTRIBUTE_SHAPE = 'storage: { type: allowlist-distribute, options: { storage: { type: local } } }';

const SLOT = 'storage';

const noStamps = (kind: string): string =>
	`the ${kind} storage has no imposedStamps (a write cannot be replayed on it): wrap a storage that declares it (local): ${DISTRIBUTE_SHAPE}`;

export function createAllowlistDistributePlugin(client: DistributionClient): StoragePlugin {
	return {
		extensionPoint: 'storage',
		backendKind: DISTRIBUTE_TYPE,
		// Before the wrapped storage is known.
		capabilities: distributedCapabilities({
			hierarchy: 'unlimited',
			linkTypes: ['blockedBy', 'duplicateOf', 'causedBy'],
			status: 'free',
			history: 'stored',
			activity: 'stored',
			delete: 'yes',
			search: 'index',
			concurrency: 'none',
			ids: 'generated',
			labels: true,
			meta: true,
			comments: true,
			priority: true,
			assignee: true,
			claim: true,
			commentAttachments: true,
			taskAttachments: true,
			imposedStamps: true,
			writes: 'full',
			indexedGraph: true,
			events: 'client',
		}),
		capabilitiesFor(_fills, _options, subs) {
			const inner = subs?.[SLOT];
			return inner === undefined ? this.capabilities : distributedCapabilities(inner.capabilities);
		},
		storageSlots: [SLOT],
		submitsWrites: true,
		fillTechniques: {},

		validate(options) {
			const unknown = Object.keys(options).find(key => key !== SLOT);
			if (unknown !== undefined)
				return `${unknown}: unknown option for storage "${DISTRIBUTE_TYPE}" (the shape is ${DISTRIBUTE_SHAPE})`;
			return options[SLOT] === undefined
				? `${SLOT}: required, the storage that is wrapped: ${DISTRIBUTE_SHAPE}`
				: undefined;
		},

		validateSubStorages(_options, subs) {
			const inner = subs[SLOT];
			// A storage that only learns its capabilities once opened is checked at the first write.
			if (inner === undefined || inner.capabilitiesFromInstance === true) return undefined;
			return inner.capabilities.imposedStamps === true ? undefined : `${SLOT}: ${noStamps(inner.kind)}`;
		},

		describe() {
			return {
				summary:
					'Wraps another storage: reads come from it, every write is sent to all machines, each of which applies it on its own copy.',
				options: { storage: 'the wrapped storage block { type, options } (required)' },
				snippet: 'storage:\n    type: allowlist-distribute\n    options:\n        storage: { type: local }',
			};
		},

		async create(_options, context: StorageContext): Promise<StorageInstance> {
			if (context.openStorage === undefined || context.distribution === undefined) {
				throw new Error(
					`${context.source}: the host gave ${DISTRIBUTE_TYPE} no storage or no host; this is a bug of the host`
				);
			}
			const inner = await context.openStorage(SLOT);
			// An operation that is already an application is never sent again.
			if (context.delivery === 'application') return { ...inner, dispose: () => Promise.resolve() };
			const backend = new DistributeBackend({
				inner: inner.backend,
				...(inner.ready === undefined ? {} : { ready: () => inner.ready!() }),
				client,
				project: context.project.name,
				dataDir: context.dataDir,
				statuses: context.statuses.map(status => status.name),
				host: context.distribution,
				log: context.log,
			});
			return {
				backend,
				ready: async () => inner.ready?.(),
				describe: () => [
					'every write is sent to all machines; reads come from the wrapped storage:',
					...inner.describe(),
				],
				check: async () => [...client.check(), ...(await client.queueWarnings()), ...(await inner.check())],
				liveWarnings: () => client.queueWarnings(),
				takeNotices: () => [...backend.takeNotices(), ...(inner.takeNotices?.() ?? [])],
				takeReceipts: () => backend.takeReceipts(),
				dispose: () => Promise.resolve(),
			};
		},
	};
}
