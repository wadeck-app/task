import { LOCAL_CAPABILITIES } from '@wadeck-app/task-core';
import { localReplayFixture, runBackendContract } from '@wadeck-app/task-core/contract';

import { createRemoteSandbox, remoteTo } from '../../testing/remoteSandbox.js';
import { localTransportPlugin } from '../local-transport/localTransportPlugin.js';
import { RemoteBackend } from './RemoteBackend.js';
import type { TransportInstance } from './transport.js';

// The peer is a local project: everything the local storage does, except files (they do not fit a bounded operation).
const EXPECTED = { ...LOCAL_CAPABILITIES, commentAttachments: false, taskAttachments: false };

runBackendContract(
	'remote over the local transport',
	async () => {
		const sandbox = createRemoteSandbox();
		await sandbox.project('beta');
		await sandbox.project('alpha', remoteTo('beta'));
		return { backend: sandbox.open('alpha').store, dispose: () => sandbox.cleanup() };
	},
	EXPECTED,
	{
		replay: () => {
			const peer = localReplayFixture();
			return {
				...peer,
				open: onDiskWrite => {
					const inner = peer.open(onDiskWrite);
					const created = localTransportPlugin.create(
						{},
						{
							now: () => new Date(0),
							openPeer: () =>
								Promise.resolve({
									backend: inner,
									opened: () => Promise.resolve(inner),
									settings: () => ({ statuses: [], types: [], priorities: [] }),
									takeNotices: () => [],
									dispose: () => Promise.resolve(),
								}),
						}
					);
					const transport: TransportInstance = {
						call: async (...args) => (await created).call(...args),
						dispose: async () => (await created).dispose(),
					};
					return new RemoteBackend({
						transport,
						peer: 'beta',
						route: ['alpha'],
						settings: { statuses: [], types: [], priorities: [] },
						delivery: 'command',
						log: () => {},
					});
				},
			};
		},
	}
);
