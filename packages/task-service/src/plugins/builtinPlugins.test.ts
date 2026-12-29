import { isPlugin, resolveSlot } from '../plugin-host/index.js';
import type { PluginSlotError } from '../plugin-host/index.js';
import { createBuiltinRegistry } from './builtinPlugins.js';
import { registryWithout } from './registryWithout.testkit.js';

describe('the built-in plugins', () => {
	it('registers storages github, gitlab, local, migrating, remote and allowlist-distribute, each by ref and alias', () => {
		const registry = createBuiltinRegistry();

		expect(registry.list('storage').map(entry => [entry.ref, entry.aliases])).toEqual([
			['plugins.allowlist-distribute.default', ['allowlist-distribute']],
			['plugins.github.default', ['github']],
			['plugins.gitlab.default', ['gitlab']],
			['plugins.local.default', ['local']],
			['plugins.migrating.default', ['migrating']],
			['plugins.remote.default', ['remote']],
		]);
		expect(registry.lookup('local', 'storage')).toBe(registry.lookup('plugins.local.default', 'storage'));
	});

	it('every registration is well formed and documents itself with a snippet', () => {
		const registry = createBuiltinRegistry();

		for (const entry of registry.list('storage')) {
			expect(isPlugin(entry.plugin), entry.ref).toBe(true);
			expect(entry.plugin.describe().snippet, entry.ref).not.toBe('');
		}
	});

	it('declares the core points and the transport point of remote, with its built-in extension', () => {
		const registry = createBuiltinRegistry();

		expect(registry.point('storage')).toEqual({
			id: 'storage',
			need: 'required',
			default: 'local',
			declaredBy: 'core',
		});
		expect(registry.point('ordering')).toEqual({
			id: 'ordering',
			need: 'required',
			default: 'priority-then-oldest',
			declaredBy: 'core',
		});
		expect(registry.point('transport')).toEqual({ id: 'transport', need: 'required', declaredBy: 'remote' });
		expect(registry.list('transport').map(entry => [entry.ref, entry.aliases])).toEqual([
			['plugins.local-transport.default', ['local']],
		]);
	});

	it('a registry without any transport says so when one is opened, with the fix', () => {
		let caught: unknown;
		try {
			resolveSlot(registryWithout(), 'transport', {}, { file: '/c.yml', path: 'transport' });
		} catch (error) {
			caught = error;
		}

		expect((caught as PluginSlotError).message).toBe(
			'/c.yml: transport.type: the required extension point "transport" has no extension'
		);
		expect((caught as PluginSlotError).hint).toContain('declared by remote');
	});

	it('every call builds an independent registry', () => {
		const first = createBuiltinRegistry();
		const second = createBuiltinRegistry();

		expect(first).not.toBe(second);
		expect(first.lookup('local', 'storage')).toBe(second.lookup('local', 'storage'));
	});
});
