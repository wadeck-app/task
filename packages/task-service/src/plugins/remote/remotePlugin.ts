// The built-in storage `remote` (plugins.remote.default, alias remote): a wrapper with no storage of its own. Every operation goes to
// the peer project through the transport the project's config names.
import { LOCAL_CAPABILITIES } from '@wadeck-app/task-core';

import type { CheckLine, StorageContext, StorageInstance, StoragePlugin } from '../kinds.js';
import { REMOTE_CAPABILITIES, RemoteBackend } from './RemoteBackend.js';

export const REMOTE_SHAPE =
	'storage: { type: remote, options: { peer: <project on the peer>, transport: { type: local } } }';

const KNOWN_OPTIONS = ['peer', 'transport'];

/** Every supported row of the static table is only the most a peer can offer. */
const NOTES = Object.fromEntries(
	Object.entries(LOCAL_CAPABILITIES)
		.filter(([name]) => REMOTE_CAPABILITIES[name as keyof typeof REMOTE_CAPABILITIES] !== false)
		.map(([name]) => [name, 'at most: the storage of the peer decides'])
);

function errorLine(error: unknown): CheckLine {
	const { hint } = error as { hint?: unknown };
	return {
		name: 'peer',
		status: 'error',
		text: error instanceof Error ? error.message : String(error),
		fix: typeof hint === 'string' ? hint : 'Run task storage check on the peer project and fix what it reports',
	};
}

export const remotePlugin: StoragePlugin = {
	extensionPoint: 'storage',
	backendKind: 'remote',
	capabilities: REMOTE_CAPABILITIES,
	capabilityNotes: NOTES,
	usesTransport: true,
	// Only the `local` transport names a project of this machine.
	holderPeer: options => {
		const transport = (options['transport'] as { type?: string } | undefined)?.type;
		return transport === 'local' || transport === 'plugins.local-transport.default'
			? (options['peer'] as string)
			: undefined;
	},
	fillTechniques: {},

	validate(options) {
		for (const key of Object.keys(options)) {
			if (!KNOWN_OPTIONS.includes(key)) {
				return `${key}: unknown option for storage "remote" (the shape is ${REMOTE_SHAPE})`;
			}
		}
		const { peer, transport } = options;
		if (typeof peer !== 'string' || peer.trim() === '') {
			return `peer: required, the reference (id, name or alias) of the project that holds the tasks: ${REMOTE_SHAPE}`;
		}
		return transport === undefined || (typeof transport === 'object' && transport !== null)
			? undefined
			: `transport: must be a block { type, options }: ${REMOTE_SHAPE}`;
	},

	describe() {
		return {
			summary: 'Holds nothing: every operation runs on the storage of another project (the peer).',
			options: {
				peer: 'the reference (id, name or alias) of the project on the peer (required)',
				transport: '{ type }: how to reach it (required; built in: local, the peer is on this machine)',
			},
			snippet: [
				'storage:',
				'    type: remote',
				'    options:',
				'        peer: <project on the peer>',
				'        transport: { type: local }',
			].join('\n'),
		};
	},

	async create(options, context: StorageContext) {
		if (context.openTransport === undefined) {
			throw new Error(
				`${context.source}: the host gave the remote storage no transport; this is a bug of the host`
			);
		}
		const peer = options['peer'] as string;
		const transport = await context.openTransport();
		const debug = context.env['TASK_DEBUG'] === '1';
		const backend = new RemoteBackend({
			transport,
			peer,
			route: [...(context.route ?? []), context.project.name],
			settings: {
				statuses: context.statuses.map(({ name, terminal, default: initial }) => ({
					name,
					terminal,
					default: initial,
				})),
				types: [...context.types],
				priorities: [...(context.priorities ?? [])],
			},
			delivery: context.delivery ?? 'command',
			log: context.log,
			debug,
			freshReads: context.freshReads === true,
			memoryCache: context.memoryCache === true,
		});
		const transportType = (options['transport'] as { type: string }).type;
		const instance: StorageInstance = {
			backend,
			ready: () => backend.ready(),
			describe: () => [`peer: ${peer}`, `transport: ${transportType}`],
			check: async () => {
				try {
					await backend.ready();
					const count = (await backend.list()).length;
					const warning = await backend.configWarning();
					return [
						{
							name: 'peer',
							status: 'ok',
							text: `"${peer}" answers over the ${transportType} transport (${count} task${count === 1 ? '' : 's'})`,
						},
						...(warning === undefined
							? []
							: [
									{
										name: 'peer-config',
										status: 'warn' as const,
										text: warning,
										fix: `Make statuses, types and priorities identical in the config.yml of "${context.project.name}" and "${peer}"`,
									},
								]),
					];
				} catch (error) {
					return [errorLine(error)];
				}
			},
			takeNotices: () => backend.takeNotices(),
			dispose: () => Promise.resolve(),
		};
		return instance;
	},
};
