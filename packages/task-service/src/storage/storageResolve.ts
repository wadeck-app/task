// Turns the structure-checked storage section of the project in effect into a plugin and its options (design 3A.3, 4.1).
// Registry lookup only: a type the schema knows (github, gitlab) but no plugin implements is a loud error, never `local`.
import { BACKEND_KINDS, NO_TRAITS } from '@wadeck-app/task-core';

import { PluginLookupError, PluginSlotError, resolveSlot } from '../plugin-host/index.js';
import type { ResolvedSlot } from '../plugin-host/index.js';
import type {
	DeclaredFills,
	ProjectFacts,
	SubStorageView,
	SubStorageViews,
	StoragePlugin,
	TaskPluginRegistry,
} from '../plugins/kinds.js';
import type { TransportPlugin } from '../plugins/kinds.js';
import { DEFAULT_STORAGE_TYPE } from '../plugins/kinds.js';
import { parseStorageSection, StorageConfigError } from './storageConfig.js';
import type { Fidelity, StorageSection } from './storageConfig.js';

/** The transport types of the remote storage removed on 2026-12-25, never to be read as plugin names. */
const REMOVED_TRANSPORT_TYPES = ['plain-http', 'machine'];

/** The fix said about an old remote config: the shape of today. */
const REMOTE_SHAPE_HINT = `The remote storage is written as storage: { type: remote, options: { peer: <project on the peer>, transport: { type: local } } }.`;

function namesType(type: string, name: string): boolean {
	return type === name || type === `plugins.${name}.default`;
}

export interface ResolvedStorage {
	/** The project's own config file: the section lives there. */
	source: string;
	/** False when the file has no storage section (the default applies, silently, exactly as before the section existed). */
	declared: boolean;
	/** As written, or `local`. */
	type: string;
	ref: string;
	plugin: StoragePlugin;
	fidelity: Fidelity;
	fills: DeclaredFills;
	/** The options the plugin validated (no `fills`). */
	options: Record<string, unknown>;
	/** The resolved storage blocks of a meta-plugin by slot (the plugin's `storageSlots` that are written). Absent for any other plugin. */
	subs?: Record<string, ResolvedStorage>;
	/** The resolved `options.transport` of a storage that uses one. */
	transport?: ResolvedSlot<TransportPlugin>;
}

function toConfigError(error: unknown): never {
	if (error instanceof PluginSlotError)
		throw new StorageConfigError(error.file, error.path, error.problem, error.hint);
	throw error;
}

function declaredKindOf(type: string): string | undefined {
	return BACKEND_KINDS.find(kind => type === kind || type === `plugins.${kind}.default`);
}

function isInstalled(registry: TaskPluginRegistry, type: string): boolean {
	try {
		registry.lookup(type, 'storage');
		return true;
	} catch (error) {
		if (error instanceof PluginLookupError) return false;
		throw error;
	}
}

/** What a plugin does implement, said where a fill it lacks is refused. */
function describeImplemented(plugin: StoragePlugin, key: string, forKey: readonly string[]): string {
	if (forKey.length > 0) return `it implements: ${forKey.join(', ')}`;
	const all = Object.entries(plugin.fillTechniques).filter(([, techniques]) => techniques.length > 0);
	if (all.length === 0) return 'it implements none: every capability is native';
	return `it implements no fill for ${key.split('.')[0]}; its fills: ${all.map(([capability, techniques]) => `${capability}: ${techniques.join(', ')}`).join('; ')}`;
}

function displayName(registry: TaskPluginRegistry, ref: string): string {
	const entry = registry.list('storage').find(candidate => candidate.ref === ref);
	return entry?.aliases[0] ?? ref;
}

/**
 * Resolves `section` (undefined: the project has none) written in `source`. Throws StorageConfigError naming the file and the dotted
 * key: unknown or not installed type, a removed one, an option the plugin refuses, a fill the plugin does not implement.
 * With `project` (the statuses and types of the config), the plugin also checks its options against them (`validateForProject`).
 */
export function resolveStorage(
	section: StorageSection | undefined,
	source: string,
	registry: TaskPluginRegistry,
	project?: ProjectFacts,
	/** The dotted path of the section in the file: `storage`, or `storage.options.<slot>` for a block held by a meta-plugin. */
	base = 'storage',
	/** The section is held by a meta-plugin: another meta-plugin is refused there (no nesting in v1). */
	nested = false
): ResolvedStorage {
	const wanted = section ?? { type: undefined, fidelity: 'strict' as const, options: {}, fills: {} };
	const type = wanted.type ?? DEFAULT_STORAGE_TYPE;
	const declaredKind = declaredKindOf(type);
	const installed = isInstalled(registry, type);
	if (nested && installed && registry.lookup(type, 'storage').storageSlots !== undefined) {
		throw new StorageConfigError(
			source,
			`${base}.type`,
			`"${type}" holds other storages and cannot be nested in another one`,
			'Use a plain storage in this slot (one that stores the tasks itself); storages that hold other storages cannot be combined in this version.'
		);
	}

	if (REMOVED_TRANSPORT_TYPES.some(removed => namesType(type, removed))) {
		throw new StorageConfigError(source, `${base}.type`, `"${type}" was removed`, REMOTE_SHAPE_HINT);
	}
	if (
		wanted.options['transport'] !== undefined &&
		!(installed && registry.lookup(type, 'storage').usesTransport === true)
	) {
		throw new StorageConfigError(
			source,
			`${base}.options.transport`,
			'a transport belongs to the remote storage',
			REMOTE_SHAPE_HINT
		);
	}

	if (!installed && declaredKind !== undefined) {
		throw new StorageConfigError(
			source,
			`${base}.type`,
			`storage type ${declaredKind} is declared but no plugin is installed; built-in types: ${registry
				.list('storage')
				.map(entry => entry.aliases[0] ?? entry.ref)
				.join(', ')}`,
			`Set ${base}.type to a built-in type (${registry
				.list('storage')
				.map(entry => entry.aliases[0] ?? entry.ref)
				.join(
					', '
				)}) or remove the storage section; ${declaredKind} arrives in a later stage of the storage design.`
		);
	}

	let resolved: ResolvedSlot<StoragePlugin>;
	try {
		resolved = resolveSlot(registry, 'storage', { type, options: wanted.options }, { file: source, path: base });
	} catch (error) {
		if (error instanceof PluginSlotError && error.problem.startsWith('unknown storage plugin')) {
			const missing = BACKEND_KINDS.filter(kind => !isInstalled(registry, kind));
			throw new StorageConfigError(
				source,
				error.path,
				error.problem,
				`${error.hint ?? ''}${missing.length === 0 ? '' : `. Declared but not installed: ${missing.join(', ')}.`}`
			);
		}
		return toConfigError(error);
	}

	const transport =
		resolved.plugin.usesTransport === true ? resolveTransport(wanted.options, source, registry, base) : undefined;

	const name = displayName(registry, resolved.ref);
	for (const [key, fill] of Object.entries(wanted.fills)) {
		const implemented = resolved.plugin.fillTechniques[key] ?? [];
		if (!implemented.includes(fill.use)) {
			throw new StorageConfigError(
				source,
				`${base}.options.fills.${key}`,
				`the "${name}" storage does not implement the fill "${fill.use}" for ${key.split('.')[0]} ` +
					`(${describeImplemented(resolved.plugin, key, implemented)})`
			);
		}
	}

	// The storage blocks of a meta-plugin: checked like a project's own section, under their own dotted key.
	let subs: Record<string, ResolvedStorage> | undefined;
	const slots = resolved.plugin.storageSlots;
	if (slots !== undefined) {
		subs = {};
		for (const slot of slots) {
			const block = wanted.options[slot];
			if (block === undefined) continue;
			subs[slot] = resolveSubStorage(block, source, registry, project, `${base}.options.${slot}`);
		}
	}

	const asKeyed = (problem: string): StorageConfigError => {
		const keyed = KEYED_PROBLEM.exec(problem);
		return keyed === null
			? new StorageConfigError(source, `${base}.options`, problem)
			: new StorageConfigError(source, `${base}.options.${keyed[1]}`, keyed[2]!);
	};
	const views = subs === undefined ? undefined : viewsOf(subs);
	if (views !== undefined) {
		const combined = resolved.plugin.validateSubStorages?.(wanted.options, views);
		if (combined !== undefined) throw asKeyed(combined);
	}
	const projectProblem =
		project === undefined ? undefined : resolved.plugin.validateForProject?.(wanted.options, project, views);
	if (projectProblem !== undefined) throw asKeyed(projectProblem);

	return {
		source,
		declared: section !== undefined,
		type,
		ref: resolved.ref,
		plugin: resolved.plugin,
		fidelity: wanted.fidelity,
		fills: wanted.fills,
		options: wanted.options,
		...(subs === undefined ? {} : { subs }),
		...(transport === undefined ? {} : { transport }),
	};
}

/** The `options.transport` block of a storage that uses one: `{ type, options }`, resolved against the `transport` point. */
function resolveTransport(
	options: Record<string, unknown>,
	source: string,
	registry: TaskPluginRegistry,
	base: string
): ResolvedSlot<TransportPlugin> {
	const path = `${base}.options.transport`;
	const block = (options['transport'] ?? {}) as Record<string, unknown>;
	const unknown = Object.keys(block).find(key => key !== 'type' && key !== 'options');
	if (unknown !== undefined) {
		throw new StorageConfigError(
			source,
			`${path}.${unknown}`,
			'unknown key (a transport block is { type, options })',
			REMOTE_SHAPE_HINT
		);
	}
	try {
		// The point is `required`: the answer is an extension or an error, never empty.
		return resolveSlot(registry, 'transport', block, { file: source, path })!;
	} catch (error) {
		return toConfigError(error);
	}
}

const KEYED_PROBLEM = /^([A-Za-z][A-Za-z0-9_.-]*): ([\s\S]+)$/;

/** One option of a meta-plugin holding a storage block: parsed like a project section (its path in the messages), then resolved. */
function resolveSubStorage(
	block: unknown,
	source: string,
	registry: TaskPluginRegistry,
	project: ProjectFacts | undefined,
	path: string
): ResolvedStorage {
	const section = parseStorageSection(source, block, path);
	if (section === undefined || section.type === undefined) {
		const registered = registry.list('storage').map(entry => entry.aliases[0] ?? entry.ref);
		throw new StorageConfigError(
			source,
			`${path}.type`,
			'required (there is no default for a storage held by another one)',
			`Registered storage plugins: ${registered.join(', ')}`
		);
	}
	return resolveStorage(section, source, registry, project, path, true);
}

function viewsOf(subs: Record<string, ResolvedStorage>): SubStorageViews {
	return Object.fromEntries(
		Object.entries(subs).map(([slot, sub]): [string, SubStorageView] => [
			slot,
			{
				slot,
				type: sub.type,
				ref: sub.ref,
				kind: sub.plugin.backendKind,
				...(sub.plugin.usesTransport === true ? { capabilitiesFromInstance: true as const } : {}),
				capabilities: sub.plugin.capabilitiesFor?.(sub.fills, sub.options) ?? sub.plugin.capabilities,
				traits: facts => sub.plugin.traitsFor?.(sub.options, sub.fills, facts) ?? NO_TRAITS,
				location: sub.plugin.locationOf?.(sub.options),
			},
		])
	);
}

/** The views of the sub-storages of a resolved storage, as the hooks of its plugin take them; empty for a plugin without slots. */
export function subStorageViews(resolvedStorage: ResolvedStorage): SubStorageViews {
	return resolvedStorage.subs === undefined ? {} : viewsOf(resolvedStorage.subs);
}
