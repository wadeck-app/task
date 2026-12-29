import * as fs from 'node:fs';
import * as path from 'node:path';

import { loadRegistry } from '@wadeck-app/project-sdk';

import { checkStorage } from '../storage/storageCheck.js';
import { StorageConfigError } from '../storage/storageConfig.js';
import { createSharedRegistrySandbox } from '../testing/testHelpers.js';
import type { SharedRegistrySandbox } from '../testing/testHelpers.js';
import { loadProjectSetup } from './projectConfig.js';
import { ownConfigFile, registryStorage } from './storage.js';
import type { TaskStorage } from './storage.js';
import { setConfigWarningHandler } from './storageKey.js';

let sandbox: SharedRegistrySandbox;
let storage: TaskStorage;
let warnings: string[];

beforeEach(async () => {
	sandbox = createSharedRegistrySandbox();
	const project = await sandbox.register('shop', sandbox.dir('shop'));
	storage = registryStorage(loadRegistry(sandbox.registryDir), sandbox.registryDir, project);
	warnings = [];
	setConfigWarningHandler(message => warnings.push(message));
});

afterEach(() => {
	setConfigWarningHandler(undefined);
	sandbox.cleanup();
});

function write(file: string, yml: string): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, yml);
}

const globalConfigDir = (): string => path.join(sandbox.root, 'global');
const setup = () => loadProjectSetup(storage, { globalConfigDir: globalConfigDir() });

function refusal(): StorageConfigError {
	try {
		setup();
	} catch (error) {
		expect(error).toBeInstanceOf(StorageConfigError);
		return error as StorageConfigError;
	}
	throw new Error('expected a refusal');
}

describe('the old key "strategy:"', () => {
	it('is read as "storage:", with one warning naming the file and the fix', () => {
		write(ownConfigFile(storage), 'strategy:\n  type: local\n');

		expect(setup().resolvedStorage).toMatchObject({ declared: true, type: 'local' });
		setup();

		expect(warnings).toEqual([
			`${ownConfigFile(storage)}: "strategy:" is deprecated, it was renamed "storage:". Fix: rename the key "strategy:" to "storage:" in that file (keep its content).`,
		]);
	});

	it('the new key warns about nothing', () => {
		write(ownConfigFile(storage), 'storage:\n  type: local\n');

		expect(setup().deprecations).toEqual([]);
		expect(warnings).toEqual([]);
	});

	it('both keys are an error naming the file and the fix', () => {
		write(ownConfigFile(storage), 'storage:\n  type: local\nstrategy:\n  type: local\n');

		const error = refusal();

		expect(error.message).toContain(ownConfigFile(storage));
		expect(error.message).toContain('both "storage:" and "strategy:"');
		expect(error.hint).toContain('Delete the "strategy:" section');
	});

	it.each(['storage', 'strategy'])('the global config may not hold "%s:", named as written', key => {
		write(path.join(globalConfigDir(), 'config.yml'), `${key}:\n  type: local\n`);

		expect(refusal().message).toContain(`config.yml: ${key}: not allowed in the global config`);
	});

	it('storage check shows it as a warning line with the fix', async () => {
		write(ownConfigFile(storage), 'strategy:\n  type: local\n');

		const check = await checkStorage({ storage, globalConfigDir: globalConfigDir(), project: { name: 'shop' } });

		expect(check.lines).toContainEqual(
			expect.objectContaining({ name: 'config', status: 'warn', text: expect.stringContaining('deprecated') })
		);
	});
});

describe('the remote storage', () => {
	const SHAPE =
		'storage: { type: remote, options: { peer: <project on the peer>, transport: { type: <transport> } } }';

	it.each([
		'storage:\n  type: remote\n',
		'storage:\n  type: machine\n',
		'storage:\n  type: local\n  options:\n    transport: machine\n',
	])('is refused with the new shape, not available yet: %j', yml => {
		write(ownConfigFile(storage), yml);

		const error = refusal();

		expect(error.message).toContain('not available yet');
		expect(error.hint).toContain(SHAPE);
		expect(error.hint).toContain('local, github, gitlab');
	});
});
