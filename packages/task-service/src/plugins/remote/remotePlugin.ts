// The built-in strategy `remote` (plugins.remote.default, alias remote): the tasks of a project live on ANOTHER computer, behind a
// `task serve` there (stage 4 of the storage design). The server is the single writer and raises the queue events; this side speaks
// the protocol of task-core/remote through a transport plugin (`strategy.options.transport`, default plain-http).
import { DEFAULT_MAX_HOPS, LOCAL_TRAITS, REMOTE_CAPABILITIES, checkMaxHops } from '@wadeck-app/task-core';

import type { ReadNotice, StrategyContext, StrategyInstance, StrategyPlugin } from '../kinds.js';
import { RemoteBackend } from './RemoteBackend.js';
import { checkRemote } from './remoteCheck.js';

const KNOWN_OPTIONS = ['project', 'transport', 'maxHops'] as const;

function describeFound(value: unknown): string {
	return JSON.stringify(value) ?? String(value);
}

function isMapping(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The address of a server as the identity of its storage: two projects behind the same server share their tasks. */
export function remoteLocation(options: Record<string, unknown>): string | undefined {
	const transport = options['transport'];
	const transportOptions = isMapping(transport) ? transport['options'] : undefined;
	// Through the machine CLI the storage is the project on the peer, not an address.
	if (isMapping(transport) && transport['type'] === 'machine' && isMapping(transportOptions)) {
		const { peer, project } = transportOptions;
		return typeof peer === 'string' && typeof project === 'string'
			? `remote machine://${peer.toLowerCase()}/${project.toLowerCase()}`
			: undefined;
	}
	const url = isMapping(transportOptions) ? transportOptions['url'] : undefined;
	if (typeof url !== 'string') return undefined;
	try {
		const parsed = new URL(url);
		return `remote ${parsed.protocol}//${parsed.host.toLowerCase()}${parsed.pathname.replace(/\/+$/, '')}`;
	} catch {
		return undefined;
	}
}

export const remotePlugin: StrategyPlugin = {
	extensionPoint: 'strategy',
	backendKind: 'remote',
	capabilities: REMOTE_CAPABILITIES,
	// The server stores what the local store stores: nothing is missing, so nothing is filled.
	fillTechniques: {},
	// A remote project keeps what a local one keeps; a write is a network round trip (the estimate of `migrate --dry-run`).
	traitsFor: () => ({ ...LOCAL_TRAITS, cost: { requests: 3, seconds: 0.15, read: { requests: 1, seconds: 0.05 } } }),
	locationOf: remoteLocation,

	validate(options) {
		for (const key of Object.keys(options)) {
			if (!(KNOWN_OPTIONS as readonly string[]).includes(key)) {
				return `${key}: unknown option for strategy "remote" (known: ${KNOWN_OPTIONS.join(', ')})`;
			}
		}
		const { project, transport, maxHops } = options;
		if (transport === undefined) {
			return 'transport: required (how to reach the server: { type: plain-http, options: { url, tokenEnv } } or { type: machine, options: { peer, project } })';
		}
		if (!isMapping(transport)) {
			return `transport: must be a mapping with type and options, found ${describeFound(transport)}`;
		}
		if (project !== undefined && (typeof project !== 'string' || project.trim() === '')) {
			return `project: must be the id or the name of the project the server serves, found ${describeFound(project)}`;
		}
		if (maxHops !== undefined) {
			const checked = checkMaxHops(maxHops);
			if (typeof checked === 'string') return `maxHops: ${checked}`;
		}
		return undefined;
	},

	describe() {
		return {
			summary:
				'The tasks live on another computer: a task serve there stores them (single writer) and raises the queue events; this machine reaches it through the transport below, with the task protocol 1 and 2 (what the transport needs and risks is said on its own line).',
			options: {
				project:
					'id (or unique id prefix) or name of the project the server serves; checked at the first call, so a wrong address cannot write to another project (optional)',
				maxHops: `the most task servers a request may cross, this one included, a loop of remote projects ends there (whole number >= 1, default ${DEFAULT_MAX_HOPS}; optional)`,
				transport:
					'{ type: plain-http, options: { url, tokenEnv | tokenFile, timeoutSeconds } } or { type: machine, options: { peer, project, wake, shell, timeoutSeconds, approvalWaitSeconds } } (the machine CLI): how to reach the server (required)',
			},
			snippet: [
				'strategy:',
				'    type: remote',
				'    options:',
				'        project: shop # optional safety check',
				'        transport:',
				'            type: plain-http',
				'            options:',
				'                url: http://nas.lan:7788',
				'                tokenEnv: TASK_REMOTE_TOKEN',
				'                timeoutSeconds: 10',
			].join('\n'),
		};
	},

	async create(rawOptions, context: StrategyContext) {
		if (context.openTransport === undefined) {
			throw new Error(
				`${context.source}: strategy.options.transport is not available to the remote strategy (the host did not open it); this is a bug of the host`
			);
		}
		const transport = await context.openTransport();
		const notices: ReadNotice[] = [];
		const seen = new Set<string>();
		const notice = (next: ReadNotice): void => {
			if (seen.has(next.text)) return;
			seen.add(next.text);
			notices.push(next);
		};
		const expectedProject = typeof rawOptions['project'] === 'string' ? rawOptions['project'].trim() : undefined;
		const maxHops = typeof rawOptions['maxHops'] === 'number' ? rawOptions['maxHops'] : undefined;
		const backend = new RemoteBackend({
			transport,
			notice,
			...(expectedProject === undefined ? {} : { expectedProject }),
			...(maxHops === undefined ? {} : { maxHops }),
			...(context.suppressEvents === true ? { suppressEvents: true } : {}),
			projectName: context.project.name,
		});
		const instance: StrategyInstance = {
			backend,
			describe: () => [
				`server: ${transport.baseUrl}`,
				`project: ${expectedProject === undefined ? 'whatever the server serves (strategy.options.project is not set)' : expectedProject}`,
				...transport.describe(),
				'events: raised by the server, none by this machine',
				'mode: read and write (the server is the single writer, one write at a time; the server clock decides the lease of a claim)',
			],
			check: () =>
				checkRemote({
					info: () => backend.info(),
					url: transport.baseUrl,
					...(transport.tokenless === true ? { tokenless: true } : {}),
					expectedProject,
					facts: { statuses: context.statuses, types: context.types },
					now: Date.now,
				}),
			takeNotices: () => notices.splice(0, notices.length),
			currentCapabilities: () => backend.capabilities,
			dispose: () => transport.dispose(),
		};
		return instance;
	},
};
