import type { ExtensionPointDeclaration } from './extensionPoint.js';
import { fixturePlugin } from './pluginContract.testkit.js';
import type { FixtureKinds } from './pluginContract.testkit.js';
import { PluginLookupError, PluginRegistrationError, createPluginRegistry } from './PluginRegistry.js';
import { PluginSlotError, resolveSlot } from './resolveSlot.js';

const LOCATION = { file: '/reg/config.yml', path: 'slot' };

type Point = ExtensionPointDeclaration<keyof FixtureKinds & string>;

const alpha: Point = { id: 'alpha', need: 'required', default: 'one', declaredBy: 'core' };
const beta: Point = { id: 'beta', need: 'required', declaredBy: 'maker' };

function registry(points: Point[] = [alpha, beta]) {
	return createPluginRegistry<FixtureKinds>(points);
}

function caught(run: () => unknown): PluginSlotError {
	try {
		run();
	} catch (error) {
		expect(error).toBeInstanceOf(PluginSlotError);
		return error as PluginSlotError;
	}
	throw new Error('expected an error');
}

describe('declaring extension points', () => {
	it('gives back the declaration of a point', () => {
		expect(registry().point('beta')).toEqual(beta);
	});

	it('refuses a point declared twice, naming both declarers', () => {
		expect(() => registry([alpha, { id: 'alpha', need: 'optional', declaredBy: 'maker' }])).toThrow(
			new PluginRegistrationError(
				'cannot declare the extension point "alpha" for "maker": "core" already declares it; a point has one declarer, rename one of the two'
			)
		);
	});

	it.each(['', 'Bad', 'a.b'])('refuses the malformed point id %j', id => {
		expect(() => registry([{ id: id as 'alpha', need: 'required', declaredBy: 'maker' }])).toThrow(
			/cannot declare the extension point .* for "maker": the id must match/
		);
	});

	it('an extension of a point whose declaring plugin is absent is an error', () => {
		const only = registry([alpha]);

		expect(() => only.register('plugins.one.default', fixturePlugin('beta'), ['one'])).toThrow(
			'cannot register "plugins.one.default": no extension point "beta" is declared (a point is declared by the core or by its plugin: add that plugin). Declared points: alpha (core)'
		);
	});

	it('looking up or listing an unknown point is an error', () => {
		const only = registry([alpha]);

		expect(() => only.lookup('one', 'beta')).toThrow(PluginLookupError);
		expect(() => only.list('beta')).toThrow('no extension point "beta" is declared');
		expect(() => only.point('beta')).toThrow('no extension point "beta" is declared');
	});
});

describe('ids are unique per point', () => {
	it('the same ref and alias may serve two points', () => {
		const both = registry();
		const first = fixturePlugin('alpha');
		const second = fixturePlugin('beta');
		both.register('plugins.local.default', first, ['local']);
		both.register('plugins.local.default', second, ['local']);

		expect(both.lookup('local', 'alpha')).toBe(first);
		expect(both.lookup('local', 'beta')).toBe(second);
		expect(both.lookup('plugins.local.default', 'beta')).toBe(second);
	});

	it('a duplicate alias in one point names the point, the owner and the fix', () => {
		const one = registry();
		one.register('plugins.one.default', fixturePlugin('alpha'), ['local']);

		expect(() => one.register('plugins.two.default', fixturePlugin('alpha'), ['local'])).toThrow(
			'cannot register "plugins.two.default": alias "local" is already used by "plugins.one.default" for the point "alpha"; give one of them another id'
		);
	});

	it('a duplicate ref in one point names the point and the fix', () => {
		const one = registry();
		one.register('plugins.one.default', fixturePlugin('alpha'));

		expect(() => one.register('plugins.one.default', fixturePlugin('alpha'))).toThrow(
			'cannot register "plugins.one.default": "plugins.one.default" is already registered for the point "alpha"; give one of them another id'
		);
	});
});

describe('resolving a point', () => {
	it('takes the default the point declares when no id is configured', () => {
		const one = registry();
		one.register('plugins.one.default', fixturePlugin('alpha'), ['one']);

		expect(resolveSlot(one, 'alpha', {}, LOCATION)?.ref).toBe('plugins.one.default');
	});

	it('a required point with no default and no configured id is an error listing the extensions', () => {
		const one = registry();
		one.register('plugins.one.default', fixturePlugin('beta'), ['one']);

		const error = caught(() => resolveSlot(one, 'beta', {}, LOCATION));

		expect(error.message).toBe('/reg/config.yml: slot.type: required');
		expect(error.hint).toBe('Registered beta plugins: one (plugins.one.default)');
	});

	it('an optional point with no default and no configured id stays empty', () => {
		const optional = registry([{ id: 'beta', need: 'optional', declaredBy: 'maker' }]);

		expect(resolveSlot(optional, 'beta', {}, LOCATION)).toBeUndefined();
	});

	it.each([[{}], [{ type: 'x' }]])('a required point without any extension is an error with a fix (%j)', slot => {
		const error = caught(() => resolveSlot(registry(), 'beta', slot, LOCATION));

		expect(error.message).toBe('/reg/config.yml: slot.type: the required extension point "beta" has no extension');
		expect(error.hint).toBe('Add a plugin that provides a beta extension (the point is declared by maker)');
	});

	it('a declared default that nothing registered is an unknown id', () => {
		const one = registry();
		one.register('plugins.two.default', fixturePlugin('alpha'), ['two']);

		expect(caught(() => resolveSlot(one, 'alpha', {}, LOCATION)).message).toBe(
			'/reg/config.yml: slot.type: unknown alpha plugin "one"'
		);
	});

	it('an unknown point is an error naming file and key', () => {
		const error = caught(() => resolveSlot(registry([alpha]), 'beta', { type: 'x' }, LOCATION));

		expect(error.message).toBe('/reg/config.yml: slot.type: no extension point "beta" is declared');
		expect(error.hint).toBe('Declared points: alpha (core)');
	});
});
