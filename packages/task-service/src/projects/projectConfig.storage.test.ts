import * as fs from 'node:fs';
import * as path from 'node:path';

import { loadRegistry, setParent } from '@wadeck-app/project-sdk';

import { createBuiltinRegistry } from '../plugins/builtinPlugins.js';
import type { TaskPluginRegistry } from '../plugins/kinds.js';
import { registryWithout } from '../plugins/registryWithout.testkit.js';
import { loadProjectSetup, loadTaskConfig } from './projectConfig.js';
import { StorageConfigError } from '../storage/storageConfig.js';
import { ownConfigFile, registryStorage } from './storage.js';
import type { TaskStorage } from './storage.js';
import { createSharedRegistrySandbox } from '../testing/testHelpers.js';
import type { SharedRegistrySandbox } from '../testing/testHelpers.js';

let sandbox: SharedRegistrySandbox;

beforeEach(() => {
	sandbox = createSharedRegistrySandbox();
});

afterEach(() => {
	sandbox.cleanup();
});

function write(file: string, yml: string): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, yml);
}

async function single(): Promise<TaskStorage> {
	const project = await sandbox.register('shop', sandbox.dir('shop'));
	return registryStorage(loadRegistry(sandbox.registryDir), sandbox.registryDir, project);
}

async function chain(): Promise<TaskStorage> {
	await sandbox.register('base', sandbox.dir('base'));
	const child = await sandbox.register('shop', sandbox.dir('shop'));
	await setParent(sandbox.registryDir, 'shop', 'base');
	const registry = loadRegistry(sandbox.registryDir);
	return registryStorage(
		registry,
		sandbox.registryDir,
		registry.projects.find(p => p.id === child.id)!
	);
}

function setup(storage: TaskStorage, registry: TaskPluginRegistry = createBuiltinRegistry()) {
	return loadProjectSetup(storage, {
		globalConfigDir: path.join(sandbox.root, 'global'),
		registry,
	});
}

describe('loadProjectSetup: a project without a storage section', () => {
	it('is local, strict, not declared, and says nothing', async () => {
		const storage = await single();

		const { resolvedStorage, config } = setup(storage);

		expect(resolvedStorage).toMatchObject({
			declared: false,
			type: 'local',
			fidelity: 'strict',
			source: ownConfigFile(storage),
		});
		expect(config.statuses).toEqual(['backlog', 'in-progress', 'done']);
	});

	it('an existing config without the section behaves exactly as before', async () => {
		const storage = await single();
		write(ownConfigFile(storage), 'statuses:\n  - todo\n  - done\ntypes:\n  - bug\n');

		const { resolvedStorage, config } = setup(storage);

		expect(resolvedStorage.declared).toBe(false);
		expect(config.types).toEqual(['bug']);
	});
});

describe('loadProjectSetup: the storage section', () => {
	it('reads storage: { type: local } as declared', async () => {
		const storage = await single();
		write(ownConfigFile(storage), 'storage:\n    type: local\n');

		expect(setup(storage).resolvedStorage).toMatchObject({
			declared: true,
			type: 'local',
			ref: 'plugins.local.default',
		});
	});

	it('is local scope: a parent storage is valid in its file but never reaches the child', async () => {
		const storage = await chain();
		const [parentFile] = storage.configFiles as [string, string];
		write(parentFile, 'storage:\n    type: local\n    fidelity: degrade\n');

		const { resolvedStorage } = setup(storage);

		expect(resolvedStorage).toMatchObject({ declared: false, fidelity: 'strict' });
	});

	it('a parent whose storage is a type with no plugin does not break the child that has none', async () => {
		const storage = await chain();
		const [parentFile] = storage.configFiles as [string, string];
		write(parentFile, 'storage:\n    type: gitlab\n');

		expect(setup(storage, registryWithout('gitlab')).resolvedStorage.type).toBe('local');
	});

	it('a structural error in an ANCESTOR layer names the ancestor file', async () => {
		const storage = await chain();
		const [parentFile] = storage.configFiles as [string, string];
		write(parentFile, 'storage:\n    repo: o/n\n');

		expect(() => loadTaskConfig(storage, sandbox.root)).toThrow(`${parentFile}: storage.repo: unknown key`);
	});

	it('a structural error in the own layer names the file and the dotted key, from loadTaskConfig too', async () => {
		const storage = await single();
		write(ownConfigFile(storage), 'storage:\n    options:\n        token: abc\n');

		let failure: unknown;
		try {
			loadTaskConfig(storage, sandbox.root);
		} catch (error) {
			failure = error;
		}

		expect(failure).toBeInstanceOf(StorageConfigError);
		expect((failure as StorageConfigError).message).toBe(
			`${ownConfigFile(storage)}: storage.options.token: a credential must not be written in the config file`
		);
	});

	it('type: gitlab fails loudly in setup, naming the file', async () => {
		const storage = await single();
		write(ownConfigFile(storage), 'storage:\n    type: gitlab\n');

		expect(() => setup(storage, registryWithout('gitlab'))).toThrow(
			`${ownConfigFile(storage)}: storage.type: storage type gitlab is declared but no plugin is installed; built-in types: allowlist-distribute, github, local`
		);
	});

	it('an option the plugin refuses names the file and the dotted key', async () => {
		const storage = await single();
		write(ownConfigFile(storage), 'storage:\n    type: local\n    options:\n        repo: o/n\n');

		expect(() => setup(storage)).toThrow(
			`${ownConfigFile(storage)}: storage.options.repo: unknown option for storage "local"`
		);
	});

	it('pluginsDir is refused with its reason', async () => {
		const storage = await single();
		write(ownConfigFile(storage), 'storage:\n    pluginsDir: /plugins\n');

		expect(() => setup(storage)).toThrow(/storage\.pluginsDir: external plugins are not supported in this version/);
	});

	it('an empty "storage:" key is refused, not read as the default', async () => {
		const storage = await single();
		write(ownConfigFile(storage), 'storage:\n');

		expect(() => setup(storage)).toThrow(/storage: must be a mapping of type, fidelity and options, found null/);
	});
});

describe('the global config', () => {
	it('refuses a storage: it belongs to one project, with the file named', async () => {
		const storage = await single();
		const globalFile = path.join(sandbox.root, 'global', 'config.yml');
		write(globalFile, 'storage:\n    type: local\n');

		let failure: unknown;
		try {
			setup(storage);
		} catch (error) {
			failure = error;
		}

		expect(failure).toBeInstanceOf(StorageConfigError);
		expect((failure as StorageConfigError).message).toBe(
			`${globalFile}: storage: not allowed in the global config (it holds defaults only)`
		);
		expect((failure as StorageConfigError).hint).toMatch(/config\.yml of the project/);
	});
});
