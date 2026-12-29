import { LOCAL_CAPABILITIES } from '@wadeck-app/task-core';

import { createBuiltinRegistry } from '../plugins/builtinPlugins.js';
import type { StoragePlugin, TaskPluginRegistry } from '../plugins/kinds.js';
import { registryWithout } from '../plugins/registryWithout.testkit.js';
import { parseStorageSection, StorageConfigError } from './storageConfig.js';
import { resolveStorage } from './storageResolve.js';

const FILE = '/reg/projects/p1/task/config/config.yml';

function resolve(section: unknown, registry: TaskPluginRegistry = createBuiltinRegistry()) {
	return resolveStorage(parseStorageSection(FILE, section), FILE, registry);
}

function failure(section: unknown, registry?: TaskPluginRegistry): StorageConfigError {
	try {
		resolve(section, registry);
	} catch (error) {
		expect(error).toBeInstanceOf(StorageConfigError);
		return error as StorageConfigError;
	}
	throw new Error(`expected a refusal for ${JSON.stringify(section)}`);
}

/** A storage plugin that takes a token and implements two fills, to exercise what `local` cannot. */
function fakeStorage(): StoragePlugin {
	return {
		extensionPoint: 'storage',
		backendKind: 'github',
		capabilities: LOCAL_CAPABILITIES,
		fillTechniques: { meta: ['labels'] },
		validate: options => (options['repo'] === undefined ? 'repo: required' : undefined),
		create: () => Promise.reject(new Error('not used')),
		describe: () => ({ summary: 'fake', options: {}, snippet: '' }),
	};
}

describe('resolveStorage: the default', () => {
	it('a project without a storage section is local, strict, with no fill, and not "declared"', () => {
		const resolved = resolve(undefined);

		expect(resolved).toMatchObject({
			source: FILE,
			declared: false,
			type: 'local',
			ref: 'plugins.local.default',
			fidelity: 'strict',
			fills: {},
			options: {},
		});
		expect(resolved.plugin.backendKind).toBe('local');
	});

	it.each([[{ type: 'local' }], [{ type: 'plugins.local.default' }], [{}], [{ fidelity: 'degrade' }]])(
		'%j resolves to local and counts as declared',
		section => {
			const resolved = resolve(section);

			expect(resolved.declared).toBe(true);
			expect(resolved.ref).toBe('plugins.local.default');
		}
	);

	it('keeps the fidelity written', () => {
		expect(resolve({ type: 'local', fidelity: 'degrade' }).fidelity).toBe('degrade');
	});
});

describe('resolveStorage: types declared but not installed fail loudly, never fall back to local', () => {
	it.each(['gitlab', 'plugins.gitlab.default'])('%s', type => {
		const error = failure({ type }, registryWithout('gitlab'));
		const bare = type.replace(/^plugins\.|\.default$/g, '');

		expect(error.message).toBe(
			`${FILE}: storage.type: storage type ${bare} is declared but no plugin is installed; built-in types: allowlist-distribute, github, local, migrating, remote`
		);
		expect(error.path).toBe('storage.type');
		expect(error.hint).toMatch(
			/Set storage.type to a built-in type \((allowlist-distribute, github, local, migrating, remote)\) or remove the storage section/
		);
	});

	it('a type that is not even declared lists what is registered and what is declared but missing', () => {
		const error = failure({ type: 'foo' }, registryWithout('gitlab'));

		expect(error.message).toBe(`${FILE}: storage.type: unknown storage plugin "foo"`);
		expect(error.hint).toBe(
			'Registered storage plugins: allowlist-distribute (plugins.allowlist-distribute.default), github (plugins.github.default), local (plugins.local.default), migrating (plugins.migrating.default), remote (plugins.remote.default). Declared but not installed: gitlab.'
		);
	});
});

describe('resolveStorage: the plugin validates its options', () => {
	it('local takes none: the option is named with its dotted key', () => {
		const error = failure({ type: 'local', options: { path: '/x' } });

		expect(error.path).toBe('storage.options.path');
		expect(error.message).toBe(
			`${FILE}: storage.options.path: unknown option for storage "local" (it takes no option: the data lives in the shared project registry)`
		);
	});

	it('a fill the plugin does not implement is refused, with what it does implement', () => {
		const error = failure({ type: 'local', options: { fills: { meta: 'labels' } } });

		expect(error.message).toBe(
			`${FILE}: storage.options.fills.meta: the "local" storage does not implement the fill "labels" for meta (it implements none: every capability is native)`
		);
		expect(error.path).toBe('storage.options.fills.meta');
	});

	it('a fill the plugin implements is kept', () => {
		const registry = createBuiltinRegistry();
		registry.register('plugins.fake.default', fakeStorage(), ['fake']);

		const resolved = resolve({ type: 'fake', options: { repo: 'o/n', fills: { meta: 'labels' } } }, registry);

		expect(resolved.fills).toEqual({ meta: { use: 'labels', fidelity: 'strict' } });
		expect(resolved.options).toEqual({ repo: 'o/n' });
	});

	it('a technique of the table that this plugin lacks lists the ones it has', () => {
		const registry = createBuiltinRegistry();
		registry.register('plugins.fake.default', fakeStorage(), ['fake']);

		const error = failure(
			{ type: 'fake', fidelity: 'degrade', options: { repo: 'o/n', fills: { meta: 'body-block' } } },
			registry
		);

		expect(error.message).toBe(
			`${FILE}: storage.options.fills.meta: the "fake" storage does not implement the fill "body-block" for meta (it implements: labels)`
		);
	});

	it('a plugin message about a required option names the dotted key', () => {
		const registry = createBuiltinRegistry();
		registry.register('plugins.fake.default', fakeStorage(), ['fake']);

		expect(failure({ type: 'fake' }, registry).message).toBe(`${FILE}: storage.options.repo: required`);
	});
});

describe('resolveStorage: the remote storage and its transport', () => {
	const SHAPE = 'storage: { type: remote, options: { peer: <project on the peer>, transport: { type: local } } }';
	const remote = { peer: 'shop', transport: { type: 'local' } };

	it('resolves the peer and the transport extension', () => {
		const resolved = resolveStorage(
			{ type: 'remote', fidelity: 'strict', options: remote, fills: {} },
			FILE,
			createBuiltinRegistry()
		);

		expect(resolved.ref).toBe('plugins.remote.default');
		expect(resolved.transport?.ref).toBe('plugins.local-transport.default');
	});

	it.each([
		[{}, 'storage.options.peer'],
		[{ peer: ' ' }, 'storage.options.peer'],
		[{ transport: { type: 'plain-http' } }, 'storage.options.peer'],
		[{ ...remote, url: 'x' }, 'storage.options.url'],
		[{ peer: 'shop', transport: 'local' }, 'storage.options.transport'],
	])('options %j are refused at %s with the shape', (options, path) => {
		const error = failure({ type: 'remote', options });

		expect(error.path).toBe(path);
		expect(error.message).toContain(SHAPE);
	});

	it.each([
		[{ peer: 'shop' }, 'storage.options.transport.type', 'required'],
		[{ peer: 'shop', transport: {} }, 'storage.options.transport.type', 'required'],
		[
			{ peer: 'shop', transport: { type: 'ssh' } },
			'storage.options.transport.type',
			'unknown transport plugin "ssh"',
		],
		[{ peer: 'shop', transport: { type: 'local', host: 'x' } }, 'storage.options.transport.host', 'unknown key'],
		[
			{ peer: 'shop', transport: { type: 'local', options: { host: 'x' } } },
			'storage.options.transport.options.host',
			'takes none',
		],
	])('transport of %j is refused at %s', (options, path, problem) => {
		const error = failure({ type: 'remote', options });

		expect(error.path).toBe(path);
		expect(error.message).toContain(problem);
	});

	it('a missing transport type lists the registered transports', () => {
		expect(failure({ type: 'remote', options: { peer: 'shop' } }).hint).toContain('local');
	});

	it.each(['plain-http', 'machine'])('the removed type %s names the new shape', type => {
		const error = failure({ type, options: {} });

		expect(error.message).toBe(`${FILE}: storage.type: "${type}" was removed`);
		expect(error.hint).toContain(SHAPE);
	});

	it('a transport option on any other storage is refused with the shape', () => {
		const error = failure({ type: 'local', options: { transport: { type: 'local' } } });

		expect(error.path).toBe('storage.options.transport');
		expect(error.hint).toContain(SHAPE);
	});
});

describe('resolveStorage: the plugin checks its options against the project (statuses, types)', () => {
	const facts = {
		statuses: [
			{ name: 'todo', terminal: false, default: true, outcome: undefined },
			{ name: 'done', terminal: true, default: false, outcome: 'positive' as const },
		],
		types: ['bug'],
	};

	function withProjectCheck(check: StoragePlugin['validateForProject']): TaskPluginRegistry {
		const registry = createBuiltinRegistry();
		registry.register('plugins.fake.default', { ...fakeStorage(), validateForProject: check }, ['fake']);
		return registry;
	}

	it('hands the plugin the statuses of the project and names the file and key of its message', () => {
		const seen = vi.fn();
		const registry = withProjectCheck((options, project) => {
			seen(options, project);
			return 'statusMap.done: no entry for the status "done"';
		});

		let error: unknown;
		try {
			resolveStorage(
				parseStorageSection(FILE, { type: 'fake', options: { repo: 'o/n' } }),
				FILE,
				registry,
				facts
			);
		} catch (caught) {
			error = caught;
		}

		expect(error).toBeInstanceOf(StorageConfigError);
		expect((error as StorageConfigError).message).toBe(
			`${FILE}: storage.options.statusMap.done: no entry for the status "done"`
		);
		expect((error as StorageConfigError).path).toBe('storage.options.statusMap.done');
		expect(seen).toHaveBeenCalledWith({ repo: 'o/n' }, facts);
	});

	it('is not asked when the caller gives no facts (a bare resolution)', () => {
		const check = vi.fn(() => 'never');
		const registry = withProjectCheck(check);

		expect(
			resolveStorage(parseStorageSection(FILE, { type: 'fake', options: { repo: 'o/n' } }), FILE, registry)
		).toBeDefined();
		expect(check).not.toHaveBeenCalled();
	});

	it('a plugin without the check resolves as before', () => {
		const registry = withProjectCheck(undefined);

		expect(
			resolveStorage(parseStorageSection(FILE, { type: 'fake', options: { repo: 'o/n' } }), FILE, registry, facts)
				.type
		).toBe('fake');
	});
});
