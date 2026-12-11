// `task strategy check` of a machine-transport project: the stable keys state / cause / actor / fix and the allow set, for every state, and
// the three answers of the local `machine --help` about batch-allow (available, absent, unreadable). Nothing is contacted: the runner is a fake.
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { LOCAL_CAPABILITIES } from '@wadeck-app/task-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createPluginRegistry } from '../../plugin-host/index.js';
import { listKnownProjects } from '../../projects/knownProjects.js';
import { ownConfigFile } from '../../projects/storage.js';
import { createSharedRegistrySandbox } from '../../testing/testHelpers.js';
import { detectBatchAllow, listAllowEntries, listMachineProjects } from '../../strategy/strategyAllowEntries.js';
import { checkStrategy } from '../../strategy/strategyCheck.js';
import { createBuiltinRegistry } from '../builtinPlugins.js';
import type { BatchAllowSupport, TaskPluginKinds } from '../kinds.js';
import { remotePlugin } from '../remote/remotePlugin.js';
import { createMachinePlugin } from './machinePlugin.js';
import { createNodeMachineRunner } from './nodeMachineRunner.js';
import type { MachineOutcome, MachineRunner } from './machineRunner.js';

let root: string;
beforeEach(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-service-open-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const CONFIG =
	'strategy:\n    type: remote\n    options:\n        transport:\n            type: machine\n            options:\n                peer: thinkcentre\n                project: shop\n';
const ENTRY =
	'machine admin allow thinkcentre --stdin json --stdin-max 64k --stdin-chars utf8-text -- "task serve -p <p:name> --stdio"';

const INFO: MachineOutcome = {
	kind: 'ran',
	exitCode: 0,
	stdout: JSON.stringify({
		status: 200,
		headers: { 'X-Task-Protocol': '2' },
		body: {
			protocol: { version: 2, min: 1, max: 2 },
			server: { name: 'task-serve', version: '1' },
			project: { id: 'ab12cd34', name: 'shop' },
			capabilities: LOCAL_CAPABILITIES,
			// the statuses of a project without a config of its own: the check compares them with the local ones
			statuses: ['backlog', 'in-progress', 'done'],
			terminalStatuses: ['done'],
			types: [],
			events: { enabled: false },
		},
	}),
	stderr: '',
	timedOut: false,
	truncated: false,
};

function registryOf(outcome: MachineOutcome, batch?: BatchAllowSupport | Error) {
	const runner: MachineRunner = {
		run: () => Promise.resolve(outcome),
		...(batch === undefined
			? {}
			: { detectBatchAllow: () => (batch instanceof Error ? Promise.reject(batch) : Promise.resolve(batch)) }),
	};
	const base = createBuiltinRegistry();
	return createPluginRegistry<TaskPluginKinds>([
		{ ref: 'plugins.local.default', plugin: base.lookup('local', 'strategy'), aliases: ['local'] },
		{ ref: 'plugins.remote.default', plugin: remotePlugin, aliases: ['remote'] },
		{ ref: 'plugins.machine.default', plugin: createMachinePlugin(runner), aliases: ['machine'] },
	]) as never;
}

function target(configYml: string, registry?: unknown) {
	const configFile = path.join(root, 'config', 'config.yml');
	fs.mkdirSync(path.dirname(configFile), { recursive: true });
	fs.writeFileSync(configFile, configYml, 'utf8');
	return {
		storage: { dataDir: path.join(root, 'data'), configFiles: [configFile] },
		project: { id: 'b1b1b1b1', name: 'client', path: root },
		globalConfigDir: path.join(root, 'global'),
		env: {},
		...(registry === undefined ? {} : { registry: registry as never }),
	};
}

const PIPE = 'task strategy allow-entries -p client --json | machine batch-allow thinkcentre --manifest -';
const refusal: MachineOutcome = { kind: 'failed', code: 'refused:not-allowed', stderr: 'refused by thinkcentre' };

describe('the stable keys of task strategy check', () => {
	it('ready: the peer answered; nobody has to do anything; the entries are still listed for reference', async () => {
		const result = await checkStrategy(target(CONFIG, registryOf(INFO, { state: 'absent' })));

		expect(result).toMatchObject({
			state: 'ready',
			actor: 'nobody',
			fix: [],
			allowSet: { peers: ['thinkcentre'], batchAllow: 'absent', pipeCommands: [] },
		});
		expect(result.cause).toContain('thinkcentre answered');
		// no bearer token on this transport: the check never speaks of a token
		const auth = result.lines.find(line => line.name === 'auth');
		expect(auth?.text).toContain('no token');
		expect(result.lines.some(line => line.name === 'server-token')).toBe(false);
		expect(result.lines.map(line => line.text).join('\n')).not.toMatch(/accepts the token|token of the server/);
		expect(result.allowSet?.entries).toEqual([
			{
				peer: 'thinkcentre',
				shell: 'sh',
				text: 'task serve -p <p:name> --stdio',
				adminCommand:
					'machine admin allow thinkcentre --shell sh --stdin json --stdin-chars utf8-text --stdin-max 64k -- "task serve -p <p:name> --stdio"',
			},
		]);
	});

	it('needs-allow-entry (batch-allow absent): the admin line is the way, and the check is re-run after', async () => {
		const result = await checkStrategy(target(CONFIG, registryOf(refusal, { state: 'absent' })));

		expect(result.state).toBe('needs-allow-entry');
		expect(result.actor).toBe('the admin of thinkcentre, on the machine that holds its admin key');
		expect(result.fix).toEqual([ENTRY, 'task strategy check']);
		expect(result.allowSet).toMatchObject({ batchAllow: 'absent', pipeCommands: [] });
		expect(result.ok).toBe(false);
	});

	it('needs-allow-entry with machine batch-allow installed here: the pipe command comes first, the admin line stays', async () => {
		const result = await checkStrategy(target(CONFIG, registryOf(refusal, { state: 'available' })));

		expect(result.state).toBe('needs-allow-entry');
		expect(result.fix).toEqual([PIPE, ENTRY, 'task strategy check']);
		expect(result.allowSet).toMatchObject({ batchAllow: 'available', pipeCommands: [PIPE] });
	});

	it('a local help that cannot be read is said (message and fix), never taken as absent, and does not hide the state', async () => {
		const result = await checkStrategy(
			target(CONFIG, registryOf(refusal, { state: 'unreadable', message: 'machine --help printed nothing', fix: 'reinstall machine' }))
		);

		expect(result.state).toBe('needs-allow-entry');
		expect(result.allowSet).toMatchObject({
			batchAllow: 'unreadable',
			batchAllowMessage: 'machine --help printed nothing',
			batchAllowFix: 'reinstall machine',
			pipeCommands: [],
		});
		expect(result.fix).toEqual([ENTRY, 'task strategy check']);
	});

	it('a detector that throws is an unreadable help, not a crash of the check', async () => {
		const result = await checkStrategy(target(CONFIG, registryOf(refusal, new Error('spawn exploded'))));

		expect(result.allowSet).toMatchObject({ batchAllow: 'unreadable', batchAllowMessage: 'spawn exploded' });
		expect(result.state).toBe('needs-allow-entry');
	});

	it('a runner that cannot look at the help reports it as unreadable (the plugin never invents "absent")', async () => {
		const result = await checkStrategy(target(CONFIG, registryOf(refusal)));

		expect(result.allowSet?.batchAllow).toBe('unreadable');
	});

	it('waiting-owner-approval: a request held in a check the user runs, not approved', async () => {
		const held: MachineOutcome = { ...refusal, inputDeclaration: 'sent' };

		const result = await checkStrategy({ ...target(CONFIG, registryOf(held, { state: 'absent' })), progress: () => undefined });

		expect(result.state).toBe('waiting-owner-approval');
		expect(result.actor).toContain('the owner of thinkcentre, on thinkcentre');
		expect(result.fix[0]).toContain('task strategy check');
	});

	it('peer-unreachable', async () => {
		const result = await checkStrategy(
			target(CONFIG, registryOf({ kind: 'failed', code: 'unreachable', stderr: 'no answer' }, { state: 'absent' }))
		);

		expect(result.state).toBe('peer-unreachable');
		expect(result.fix.at(-1)).toBe('task strategy check');
	});

	it('unsupported-machine-version', async () => {
		const result = await checkStrategy(
			target(CONFIG, registryOf({ kind: 'failed', code: 'target-too-old', stderr: 'old' }, { state: 'absent' }))
		);

		expect(result.state).toBe('unsupported-machine-version');
	});

	it('refused-by-owner', async () => {
		const result = await checkStrategy(
			target(CONFIG, registryOf({ kind: 'failed', code: 'denied', stderr: 'no' }, { state: 'absent' }))
		);

		expect(result.state).toBe('refused-by-owner');
	});

	it('not-a-machine-project: a local strategy, nothing to allow, no allowSet', async () => {
		const result = await checkStrategy(target('', registryOf(INFO)));

		expect(result).toMatchObject({ state: 'not-a-machine-project', actor: 'nobody', fix: [] });
		expect(result.cause).toContain('no machine transport');
		expect(result).not.toHaveProperty('allowSet');
	});

	it('a config that cannot be used is unknown, with the fix of the error', async () => {
		const result = await checkStrategy(target(CONFIG.replace('project: shop', 'project: "a;b"'), registryOf(INFO)));

		expect(result.state).toBe('unknown');
		expect(result.fix.at(-1)).toBe('task strategy check');
	});

	it('a dry run (backend: false) asks nobody: the state is unknown and says why', async () => {
		const result = await checkStrategy(target(CONFIG, registryOf(refusal, { state: 'available' })), { backend: false });

		expect(result.state).toBe('unknown');
		expect(result.cause).toContain('does not ask the peer');
		expect(result.allowSet?.batchAllow).toBe('available');
	});

	it('keeps the existing keys: ok, errors, warnings, lines, report', async () => {
		const result = await checkStrategy(target(CONFIG, registryOf(INFO, { state: 'absent' })));

		expect(Object.keys(result)).toEqual(expect.arrayContaining(['ok', 'errors', 'warnings', 'lines', 'report']));
	});

	it('the JSON of a check carries the five new keys', async () => {
		const result = JSON.parse(JSON.stringify(await checkStrategy(target(CONFIG, registryOf(refusal, { state: 'absent' })))));

		for (const key of ['state', 'cause', 'actor', 'fix', 'allowSet']) expect(result).toHaveProperty(key);
	});
});

describe('allow entries and batch-allow detection without a check', () => {
	it('detectBatchAllow reads the plugin answer and is undefined for a project with no machine transport', async () => {
		expect(await detectBatchAllow(target(CONFIG, registryOf(INFO, { state: 'available' })))).toEqual({ state: 'available' });
		expect(await detectBatchAllow(target('', registryOf(INFO, { state: 'available' })))).toBeUndefined();
	});

	it('detectBatchAllow turns a throwing detector into unreadable', async () => {
		const found = await detectBatchAllow(target(CONFIG, registryOf(INFO, new Error('boom'))));

		expect(found).toMatchObject({ state: 'unreadable', message: 'boom' });
	});

	it('listAllowEntries still names the peer of the project', () => {
		expect(listAllowEntries(target(CONFIG, registryOf(INFO))).entries.map(entry => entry.peer)).toEqual(['thinkcentre']);
	});
});

describe('listMachineProjects (the registry projects that use the machine transport)', () => {
	it('lists only the projects with a machine transport (peers per project); a project with a broken config is reported, never dropped', async () => {
		const sandbox = createSharedRegistrySandbox();
		try {
			const own = async (name: string, yml: string) => {
				const project = await sandbox.register(name, sandbox.dir(name));
				const storage = listKnownProjects({ env: sandbox.env }).projects.find(item => item.id === project.id)!.storage;
				const file = ownConfigFile(storage);
				fs.mkdirSync(path.dirname(file), { recursive: true });
				fs.writeFileSync(file, yml);
				return project;
			};
			const shop = await own('shop', CONFIG);
			await own('plain', '');
			await own('broken', 'strategy:\n    type: nonexistent-type\n');

			const report = listMachineProjects({ env: sandbox.env });

			expect(report.registryProblem).toBeNull();
			expect(report.projects).toEqual([{ id: shop.id, name: 'shop', peers: ['thinkcentre'] }]);
			expect(report.unreadable.map(item => item.name)).toEqual(['broken']);
			expect(report.unreadable[0]?.reason).not.toBe('');
		} finally {
			sandbox.cleanup();
		}
	});

	it('is empty (and says nothing is wrong) when no project uses the machine transport', async () => {
		const sandbox = createSharedRegistrySandbox();
		try {
			await sandbox.register('plain', sandbox.dir('plain'));

			expect(listMachineProjects({ env: sandbox.env })).toEqual({ projects: [], unreadable: [], registryProblem: null });
		} finally {
			sandbox.cleanup();
		}
	});
});

describe('a machine CLI that cannot carry the request (the real runner, no process started)', () => {
	const withRunner = (runner: MachineRunner) => {
		const base = createBuiltinRegistry();
		return createPluginRegistry<TaskPluginKinds>([
			{ ref: 'plugins.local.default', plugin: base.lookup('local', 'strategy'), aliases: ['local'] },
			{ ref: 'plugins.remote.default', plugin: remotePlugin, aliases: ['remote'] },
			{ ref: 'plugins.machine.default', plugin: createMachinePlugin(runner), aliases: ['machine'] },
		]) as never;
	};

	it('no stdin channel in the local machine CLI: unsupported-machine-version, the user of this computer updates it', async () => {
		const runner = createNodeMachineRunner({
			spawn: () => {
				throw new Error('no process may be started');
			},
			detectChannel: () => Promise.resolve('absent' as const),
			detectBatchAllow: () => Promise.resolve({ state: 'absent' }),
		});

		const result = await checkStrategy(target(CONFIG, withRunner(runner)));

		expect(result).toMatchObject({ state: 'unsupported-machine-version', actor: 'the user of this computer' });
		expect(result.fix).toEqual(['machine cli update', 'task strategy check']);
		expect(result.cause).toContain('older than the stdin channel');
	});

	it('no machine CLI at all: unsupported-machine-version too, with machine --help as the test', async () => {
		const runner = createNodeMachineRunner({
			platform: 'linux',
			env: { PATH: 'x' },
			spawn: () => {
				const child = new EventEmitter();
				queueMicrotask(() => child.emit('error', Object.assign(new Error('spawn machine ENOENT'), { code: 'ENOENT' })));
				return Object.assign(child, {
					stdout: new EventEmitter(),
					stderr: new EventEmitter(),
					stdin: Object.assign(new EventEmitter(), { end: () => undefined }),
					kill: () => undefined,
				}) as never;
			},
			detectBatchAllow: () => Promise.resolve({ state: 'absent' }),
		});

		const result = await checkStrategy(target(CONFIG, withRunner(runner)));

		expect(result.state).toBe('unsupported-machine-version');
		expect(result.cause).toContain('not installed on this computer');
		expect(result.fix).toEqual(['machine --help   # must work in this terminal', 'task strategy check']);
	});
});
