import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { createPluginRegistry } from '../plugin-host/index.js';
import { createBuiltinRegistry } from '../plugins/builtinPlugins.js';
import { registryWithout } from '../plugins/registryWithout.testkit.js';
import { PluginNotImplementedError } from '../plugins/kinds.js';
import type { CheckLine, StoragePlugin, TaskPluginKinds } from '../plugins/kinds.js';
import { checkStorage } from './storageCheck.js';
import type { StorageTarget } from './storageReport.js';

let root: string;

beforeEach(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-service-open-'));
});

afterEach(() => {
	fs.rmSync(root, { recursive: true, force: true });
});

function target(configYml: string | undefined, extra: Partial<StorageTarget> = {}): StorageTarget {
	const configFile = path.join(root, 'config', 'config.yml');
	if (configYml !== undefined) {
		fs.mkdirSync(path.dirname(configFile), { recursive: true });
		fs.writeFileSync(configFile, configYml, 'utf8');
	}
	return {
		storage: { dataDir: path.join(root, 'data'), configFiles: [configFile] },
		project: { id: 'a1b2c3d4', name: 'shop', path: root },
		globalConfigDir: path.join(root, 'global'),
		env: {},
		...extra,
	};
}

/** A storage derived from local, to change one thing at a time. */
function derived(overrides: Partial<StoragePlugin>): StoragePlugin {
	return { ...createBuiltinRegistry().lookup('local', 'storage'), validate: () => undefined, ...overrides };
}

function registryWith(plugins: Record<string, StoragePlugin>) {
	const registry = createBuiltinRegistry();
	for (const [alias, plugin] of Object.entries(plugins))
		registry.register(`plugins.${alias}.default`, plugin, [alias]);
	return registry;
}

function line(lines: CheckLine[], name: string): CheckLine | undefined {
	return lines.find(l => l.name === name);
}

describe('checkStorage: a project without a storage section', () => {
	it('is fine: config, storage, then the local lines, no error and no warning', async () => {
		const result = await checkStorage(target(undefined));

		expect(result.ok).toBe(true);
		expect(result.errors).toBe(0);
		expect(result.warnings).toBe(0);
		expect(result.lines.map(l => [l.name, l.status])).toEqual([
			['config', 'ok'],
			['storage', 'ok'],
			['data', 'ok'],
			['writable', 'ok'],
			['tasks', 'ok'],
		]);
		expect(line(result.lines, 'config')?.text).toBe(
			`${path.join(root, 'config', 'config.yml')}: no storage section, local by default`
		);
		expect(line(result.lines, 'storage')?.text).toBe('local (plugins.local.default), fidelity strict');
		expect(result.report?.capabilities.every(row => row.state === 'native')).toBe(true);
	});

	it('creates nothing', async () => {
		await checkStorage(target(undefined));

		expect(fs.existsSync(path.join(root, 'data'))).toBe(false);
	});

	it('with storage: { type: local } the config line says the section is valid', async () => {
		const result = await checkStorage(target('storage:\n    type: local\n'));

		expect(line(result.lines, 'config')?.text).toBe(
			`${path.join(root, 'config', 'config.yml')}: storage section valid`
		);
		expect(result.ok).toBe(true);
	});
});

describe('checkStorage: a config that cannot be used', () => {
	it('reports the error of the config instead of throwing, with the fix, and checks nothing else', async () => {
		const result = await checkStorage(
			target('storage:\n    type: gitlab\n', { registry: registryWithout('gitlab') })
		);

		expect(result.ok).toBe(false);
		expect(result.errors).toBe(1);
		expect(result.lines).toHaveLength(1);
		expect(result.lines[0]).toMatchObject({ name: 'config', status: 'error' });
		expect(result.lines[0]!.text).toContain(
			'storage.type: storage type gitlab is declared but no plugin is installed; built-in types: allowlist-distribute, github, local, migrating, remote'
		);
		expect(result.lines[0]!.fix).toMatch(
			/Set storage.type to a built-in type \((allowlist-distribute, github, local, migrating, remote)\)/
		);
		expect(result.report).toBeUndefined();
	});

	it('an invalid YAML file is an error line too', async () => {
		const result = await checkStorage(target('storage: [a, b'));

		expect(result.ok).toBe(false);
		expect(result.lines[0]!.text).toContain('not valid YAML');
	});

	it('a literal credential is an error line with the tokenEnv fix', async () => {
		const result = await checkStorage(target('storage:\n    options:\n        token: abc\n'));

		expect(result.lines[0]).toMatchObject({ name: 'config', status: 'error' });
		expect(result.lines[0]!.fix).toMatch(/tokenEnv/);
	});
});

describe('checkStorage: tokens', () => {
	const registry = (): ReturnType<typeof registryWith> => registryWith({ tokened: derived({}) });

	it('a variable that is not set is an error with the fix, and the check goes on', async () => {
		const result = await checkStorage(
			target('storage:\n    type: tokened\n    options:\n        tokenEnv: TASK_TEST_TOKEN\n', {
				registry: registry(),
			})
		);

		expect(result.ok).toBe(false);
		expect(line(result.lines, 'token')).toMatchObject({
			status: 'error',
			text: 'TASK_TEST_TOKEN is not set (storage.options.tokenEnv)',
		});
		expect(line(result.lines, 'tasks')).toBeDefined();
	});

	it('a variable that is set is ok', async () => {
		const result = await checkStorage(
			target('storage:\n    type: tokened\n    options:\n        tokenEnv: TASK_TEST_TOKEN\n', {
				registry: registry(),
				env: { TASK_TEST_TOKEN: 'x' },
			})
		);

		expect(result.ok).toBe(true);
		expect(line(result.lines, 'token')?.status).toBe('ok');
	});

	it('a token file that does not exist is an error naming the file', async () => {
		const missing = path.join(root, 'no-token');
		const result = await checkStorage(
			target(`storage:\n    type: tokened\n    options:\n        tokenFile: '${missing.replace(/\\/g, '/')}'\n`, {
				registry: registry(),
			})
		);

		expect(line(result.lines, 'token')?.status).toBe('error');
		expect(line(result.lines, 'token')?.text).toContain('cannot be read');
	});
});

describe('checkStorage: an old remote config', () => {
	it.each([
		['type: remote\n    options:\n        transport:\n            type: plain-http\n', 'storage.options.peer'],
		['type: machine\n', 'storage.type'],
		['type: local\n    options:\n        transport: { type: plain-http }\n', 'storage.options.transport'],
	])('is an error line naming the key and the new shape (%s)', async (body, key) => {
		const result = await checkStorage(target(`storage:\n    ${body}`));

		expect(result.ok).toBe(false);
		expect(result.lines).toHaveLength(1);
		expect(result.lines[0]).toMatchObject({ name: 'config', status: 'error' });
		expect(result.lines[0]!.text).toContain(key);
		expect(`${result.lines[0]!.text} ${result.lines[0]!.fix}`).toContain(
			'storage: { type: remote, options: { peer:'
		);
	});
});

describe('checkStorage: opening the backend', () => {
	it('a backend that cannot be created is an error line with the fix of the error', async () => {
		const failing = derived({
			create: () =>
				Promise.reject(new PluginNotImplementedError('plugins.x.default', 'stage 9', 'Do the other thing')),
		});

		const result = await checkStorage(
			target('storage:\n    type: failing\n', { registry: registryWith({ failing }) })
		);

		expect(result.ok).toBe(false);
		expect(line(result.lines, 'backend')).toMatchObject({ status: 'error', fix: 'Do the other thing' });
		expect(line(result.lines, 'backend')!.text).toContain(
			'Plugin "plugins.failing.default" failed to create its instance'
		);
	});

	it('appends the lines of the plugin, and an error among them fails the check', async () => {
		const plugin = derived({
			create: async (options, context) => {
				const base = await createBuiltinRegistry().lookup('local', 'storage').create(options, context);
				return {
					...base,
					check: () =>
						Promise.resolve([
							{ name: 'reachable', status: 'error' as const, text: 'down', fix: 'start it' },
						]),
				};
			},
		});

		const result = await checkStorage(
			target('storage:\n    type: custom\n', { registry: registryWith({ custom: plugin }) })
		);

		expect(result.ok).toBe(false);
		expect(result.errors).toBe(1);
		expect(line(result.lines, 'reachable')).toEqual({
			name: 'reachable',
			status: 'error',
			text: 'down',
			fix: 'start it',
		});
	});

	it('a check that throws is an error line, not a crash', async () => {
		const plugin = derived({
			create: async (options, context) => {
				const base = await createBuiltinRegistry().lookup('local', 'storage').create(options, context);
				return { ...base, check: () => Promise.reject(new Error('boom')) };
			},
		});

		const result = await checkStorage(
			target('storage:\n    type: custom\n', { registry: registryWith({ custom: plugin }) })
		);

		expect(line(result.lines, 'backend')).toMatchObject({ status: 'error', text: 'the check itself failed: boom' });
	});

	it('disposes the instance it opened, once', async () => {
		const dispose = vi.fn(() => Promise.resolve());
		const plugin = derived({
			create: async (options, context) => ({
				...(await createBuiltinRegistry().lookup('local', 'storage').create(options, context)),
				dispose,
			}),
		});

		await checkStorage(target('storage:\n    type: custom\n', { registry: registryWith({ custom: plugin }) }));

		expect(dispose).toHaveBeenCalledTimes(1);
	});
});

describe('checkStorage: fills', () => {
	it('warns for each fill that is not exact, naming the capability and the technique', async () => {
		const plugin = derived({ fillTechniques: { meta: ['labels', 'body-block'] } });
		const yml =
			'storage:\n    type: custom\n    options:\n        fills:\n            meta: { use: body-block, fidelity: degrade }\n';

		const result = await checkStorage(target(yml, { registry: registryWith({ custom: plugin }) }));

		expect(result.ok).toBe(true);
		expect(line(result.lines, 'fills')).toEqual({
			name: 'fills',
			status: 'warn',
			text: 'meta is emulated via body-block (approximate): edits made on the forge may overwrite it',
			fix: 'Accepted by fidelity: degrade; use an exact technique (labels) to remove this warning',
		});
	});

	it('an exact fill is not a warning', async () => {
		const plugin = derived({ fillTechniques: { meta: ['labels'] } });
		const yml = 'storage:\n    type: custom\n    options:\n        fills:\n            meta: labels\n';

		const result = await checkStorage(target(yml, { registry: registryWith({ custom: plugin }) }));

		expect(line(result.lines, 'fills')).toBeUndefined();
		expect(result.warnings).toBe(0);
	});
});
