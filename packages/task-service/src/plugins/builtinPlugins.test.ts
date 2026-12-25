import { isPlugin } from '../plugin-host/index.js';
import { createBuiltinRegistry } from './builtinPlugins.js';

describe('the built-in plugins', () => {
	it('registers strategies github, gitlab, local and migrating, each by ref and alias, and no transport', () => {
		const registry = createBuiltinRegistry();

		expect(registry.list('strategy').map(entry => [entry.ref, entry.aliases])).toEqual([
			['plugins.github.default', ['github']],
			['plugins.gitlab.default', ['gitlab']],
			['plugins.local.default', ['local']],
			['plugins.migrating.default', ['migrating']],
		]);
		expect(registry.lookup('local', 'strategy')).toBe(registry.lookup('plugins.local.default', 'strategy'));
		expect(() => registry.lookup('remote', 'strategy')).toThrow();
	});

	it('every registration is well formed and documents itself with a snippet', () => {
		const registry = createBuiltinRegistry();

		for (const entry of registry.list('strategy')) {
			expect(isPlugin(entry.plugin), entry.ref).toBe(true);
			expect(entry.plugin.describe().snippet, entry.ref).not.toBe('');
		}
	});

	it('every call builds an independent registry', () => {
		const first = createBuiltinRegistry();
		const second = createBuiltinRegistry();

		expect(first).not.toBe(second);
		expect(first.lookup('local', 'strategy')).toBe(second.lookup('local', 'strategy'));
	});
});
