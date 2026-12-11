import * as fs from 'node:fs';
import * as path from 'node:path';

import { loadRegistry, setRemote } from '@wadeck-app/project-sdk';
import type { Project } from '@wadeck-app/project-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { applyRegistryRemote } from './registryRemote.js';
import { StrategyConfigError } from '../strategy/strategyConfig.js';
import type { StrategySection } from '../strategy/strategyConfig.js';
import { checkStrategy } from '../strategy/strategyCheck.js';
import { showStrategy } from '../strategy/strategyReport.js';
import { registryStorage } from './storage.js';
import type { TaskStorage } from './storage.js';
import { createSharedRegistrySandbox } from '../testing/testHelpers.js';
import type { SharedRegistrySandbox } from '../testing/testHelpers.js';

const MACHINE = '0b9f2c1e-6a3d-4c52-9f10-7d2e8a4b5c63';

// A remote strategy over the machine transport: `options` are the transport options as written in the config.
const config = (options: string): string =>
	`strategy:\n    type: remote\n    options:\n        transport:\n            type: machine\n${options}`;
const NOTHING = '            options:\n                wake: never\n';
const PEER_ONLY = `            options:\n                peer: thinkcentre\n`;
const BOTH = `            options:\n                peer: thinkcentre\n                project: shop\n`;

let sandbox: SharedRegistrySandbox;

beforeEach(() => {
	sandbox = createSharedRegistrySandbox();
});

afterEach(() => sandbox.cleanup());

/** A registered project with `configYml` as its own config and (optionally) a registry `remote`. */
async function projectWith(
	configYml: string,
	remote?: { machine: string; id: string }
): Promise<{ storage: TaskStorage; project: Project }> {
	const project = await sandbox.register('client', sandbox.dir('client'));
	if (remote !== undefined) await setRemote(sandbox.registryDir, project.id, remote);
	const registry = loadRegistry(sandbox.registryDir);
	const found = registry.projects.find(candidate => candidate.id === project.id)!;
	const storage = registryStorage(registry, sandbox.registryDir, found);
	const file = storage.configFiles[storage.configFiles.length - 1]!;
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, configYml, 'utf8');
	return { storage, project: found };
}

const targetOf = (storage: TaskStorage, project: Project) => ({
	storage,
	project: { id: project.id, name: project.name },
	globalConfigDir: path.join(sandbox.root, 'global'),
	env: {},
});

describe('the registry remote as the fallback of the machine transport (registryStorage + strategy show)', () => {
	it('registry only: peer and project come from the registry entry, and the report says so', async () => {
		const { storage, project } = await projectWith(config(NOTHING), { machine: MACHINE, id: 'shop-box' });

		const report = showStrategy(targetOf(storage, project));

		expect(report.transport?.options).toEqual({ wake: 'never', peer: MACHINE, project: 'shop-box' });
		expect(report.transport?.fromRegistry).toEqual(['peer', 'project']);
	});

	it('config only: nothing comes from the registry (it has no remote), no provenance line', async () => {
		const { storage, project } = await projectWith(config(BOTH));

		const report = showStrategy(targetOf(storage, project));

		expect(report.transport?.options).toEqual({ peer: 'thinkcentre', project: 'shop' });
		expect(report.transport?.fromRegistry).toBeUndefined();
	});

	it('mixed: what the config writes wins, only the missing option comes from the registry', async () => {
		const { storage, project } = await projectWith(config(PEER_ONLY), { machine: MACHINE, id: 'shop-box' });

		const report = showStrategy(targetOf(storage, project));

		expect(report.transport?.options).toEqual({ peer: 'thinkcentre', project: 'shop-box' });
		expect(report.transport?.fromRegistry).toEqual(['project']);
	});

	it('both written: the registry is not consulted at all, the config wins on both', async () => {
		const { storage, project } = await projectWith(config(BOTH), { machine: MACHINE, id: 'shop-box' });

		const report = showStrategy(targetOf(storage, project));

		expect(report.transport?.options).toEqual({ peer: 'thinkcentre', project: 'shop' });
		expect(report.transport?.fromRegistry).toBeUndefined();
	});

	it('neither the config nor the registry: a configuration error naming the file, the key and the command that registers it', async () => {
		const { storage, project } = await projectWith(config(NOTHING));

		let error: unknown;
		try {
			showStrategy(targetOf(storage, project));
		} catch (caught) {
			error = caught;
		}

		expect(error).toBeInstanceOf(StrategyConfigError);
		const { message, hint } = error as StrategyConfigError;
		expect(message).toContain('strategy.options.transport.options.peer');
		expect(message).toContain('the registry has no remote for this project');
		expect(hint).toContain(
			'project remote set <project> --machine <machine uuid> --id <project id on that machine>'
		);
	});

	it('a project whose registry has a remote but whose strategy is not remote: ignored, no error, no provenance', async () => {
		const { storage, project } = await projectWith('statuses:\n    - todo\n    - done\n', {
			machine: MACHINE,
			id: 'shop-box',
		});

		const report = showStrategy(targetOf(storage, project));

		expect(report.type).toBe('local');
		expect(report.transport).toBeUndefined();
	});

	it('a remote strategy over plain-http ignores the registry remote too (only the machine transport takes it)', async () => {
		const plain =
			'strategy:\n    type: remote\n    options:\n        transport:\n            type: plain-http\n            options:\n                url: http://127.0.0.1:7788\n                tokenEnv: TASK_REMOTE_TOKEN\n';
		const { storage, project } = await projectWith(plain, { machine: MACHINE, id: 'shop-box' });

		const report = showStrategy(targetOf(storage, project));

		expect(report.transport?.options).toEqual({ url: 'http://127.0.0.1:7788', tokenEnv: 'TASK_REMOTE_TOKEN' });
		expect(report.transport?.fromRegistry).toBeUndefined();
	});

	it('strategy check says which options the registry supplied (and runs no machine: backend lines left out)', async () => {
		const { storage, project } = await projectWith(config(PEER_ONLY), { machine: MACHINE, id: 'shop-box' });

		const result = await checkStrategy(targetOf(storage, project), { backend: false });

		const registryLine = result.lines.find(line => line.name === 'registry');
		expect(registryLine).toMatchObject({ status: 'ok' });
		expect(registryLine?.text).toContain('project of the machine transport come from the registry entry');
	});
});

describe('applyRegistryRemote', () => {
	const section = (options: Record<string, unknown>, type = 'remote'): StrategySection => ({
		type,
		fidelity: 'strict',
		fills: {},
		options,
	});
	const machineTransport = (options?: Record<string, unknown>): Record<string, unknown> => ({
		transport: { type: 'machine', ...(options === undefined ? {} : { options }) },
	});

	it('a transport without any options block is filled from the registry (the block is created)', () => {
		const result = applyRegistryRemote(section(machineTransport()), 'config.yml', {
			registryRemote: { machine: MACHINE, id: 'shop-box' },
		});

		expect(result.fromRegistry).toEqual(['peer', 'project']);
		expect(result.section?.options['transport']).toEqual({
			type: 'machine',
			options: { peer: MACHINE, project: 'shop-box' },
		});
	});

	it('the written section is never mutated', () => {
		const written = section(machineTransport({ wake: 'never' }));

		applyRegistryRemote(written, 'config.yml', { registryRemote: { machine: MACHINE, id: 'shop-box' } });

		expect(written.options).toEqual(machineTransport({ wake: 'never' }));
	});

	it('a malformed registry remote is the SDK problem with the way out, when an option is missing', () => {
		expect(() =>
			applyRegistryRemote(section(machineTransport({})), 'config.yml', {
				registryRemote: { problem: 'machine must be a 36-character lowercase UUID' },
			})
		).toThrow(/malformed remote: machine must be a 36-character lowercase UUID/);
	});

	it('a malformed registry remote is ignored when the config writes both options', () => {
		const result = applyRegistryRemote(
			section(machineTransport({ peer: 'thinkcentre', project: 'shop' })),
			'config.yml',
			{ registryRemote: { problem: 'bad' } }
		);

		expect(result.fromRegistry).toEqual([]);
	});

	it('the long form of the types is recognised (plugins.remote.default over plugins.machine.default)', () => {
		const result = applyRegistryRemote(
			{ ...section({ transport: { type: 'plugins.machine.default' } }, 'plugins.remote.default') },
			'config.yml',
			{ registryRemote: { machine: MACHINE, id: 'shop-box' } }
		);

		expect(result.fromRegistry).toEqual(['peer', 'project']);
	});

	it('no section, another strategy or another transport: returned as is', () => {
		const storage = { registryRemote: { machine: MACHINE, id: 'shop-box' } };

		expect(applyRegistryRemote(undefined, 'config.yml', storage).section).toBeUndefined();
		const github = section({ repo: 'a/b' }, 'github');
		expect(applyRegistryRemote(github, 'config.yml', storage).section).toBe(github);
		const http = section({ transport: { type: 'plain-http', options: {} } });
		expect(applyRegistryRemote(http, 'config.yml', storage).section).toBe(http);
	});
});
