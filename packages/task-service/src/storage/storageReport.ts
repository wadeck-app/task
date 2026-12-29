// `task storage show`: what the project's config selects, as data (the adapters print it). Reads the config and the
// environment only: it opens no backend and creates nothing, so it works offline and never contacts a server.
import { BACKEND_CAPABILITY_NAMES } from '@wadeck-app/task-core';
import type { BackendCapabilities, BackendKind } from '@wadeck-app/task-core';

import type { DeclaredFills, TaskPluginRegistry } from '../plugins/kinds.js';
import { loadProjectSetup } from '../projects/projectConfig.js';
import type { OwnLayerOverride } from '../projects/projectConfig.js';
import type { Fidelity } from './storageConfig.js';
import { techniquesOf } from './storageFills.js';
import { subStorageViews } from './storageResolve.js';
import type { ResolvedStorage } from './storageResolve.js';
import type { TaskStorage } from '../projects/storage.js';

/** Where a storage command looks: the storage and identity of the project, plus the injectable parts (tests). */
export interface StorageTarget {
	storage: TaskStorage;
	project: { id?: string; name: string; path?: string };
	globalConfigDir?: string;
	registry?: TaskPluginRegistry;
	env?: NodeJS.ProcessEnv;
	/** Read the config with this layer in place of the project's own file (the draft of `task migrate --in-place`). */
	ownLayer?: OwnLayerOverride;
	/** Keep the response caches in memory: the check leaves nothing under the data folder. */
	memoryCache?: boolean;
}

export interface CapabilityRow {
	/** A capability name, or `linkTypes.<type>` when the link types are not all stored. */
	capability: string;
	/** `partial`: the plugin says the backend does it only in part (the detail says how). */
	state: 'native' | 'partial' | 'emulated' | 'unsupported';
	detail: string;
}

export interface FillRow {
	capability: string;
	technique: string;
	/** The fidelity the project accepted for this fill. */
	fidelity: Fidelity;
	/** How faithful the technique is by nature. */
	quality: 'exact' | 'approximate' | 'lossy';
}

/** A token the options point at: the NAME of an environment variable or the path of a file, and whether it is there. Never the value. */
export interface TokenRow {
	key: string;
	source: 'env' | 'file';
	name: string;
	/** Known for a variable only; a file is looked at by `storage check`, not by `show`. */
	present?: boolean;
}

/** One storage held by another (a meta-plugin option): what `show` prints for it. Its tokens are in the report's `tokens`, under their full key. */
export interface SubStorageReport {
	/** The option of the holder that carries it (`current`, `new`). */
	slot: string;
	type: string;
	ref: string;
	kind: BackendKind;
	summary: string;
	fidelity: Fidelity;
	fills: FillRow[];
	options: Record<string, unknown>;
	capabilities: CapabilityRow[];
}

export interface StorageReport {
	project: { id?: string; name: string; path?: string };
	/** The config file the storage is read from (the project's own). */
	source: string;
	/** False when that file has no storage section: the local default applies. */
	declared: boolean;
	type: string;
	ref: string;
	kind: BackendKind;
	summary: string;
	fidelity: Fidelity;
	fills: FillRow[];
	options: Record<string, unknown>;
	tokens: TokenRow[];
	/** The storages the storage holds, by slot in config order. Absent for a storage that holds none. */
	subStorages?: SubStorageReport[];
	capabilities: CapabilityRow[];
	dataDir: string;
}

const UNSUPPORTED: Partial<Record<keyof BackendCapabilities, unknown>> = {
	hierarchy: 'none',
	history: 'none',
	activity: 'none',
	delete: 'no',
	search: 'none',
	concurrency: 'none',
	labels: false,
	meta: false,
	comments: false,
	priority: false,
	assignee: false,
	claim: false,
	writes: 'none',
};

function detailOf(value: unknown): string {
	if (typeof value === 'boolean') return value ? 'yes' : 'no';
	return String(value);
}

function emulated(fill: DeclaredFills[string]): CapabilityRow['detail'] {
	return fill.use;
}

/**
 * The capability table: native, partial (the plugin has a `notes` entry for it), emulated by a declared fill, or unsupported (a
 * backend may refuse the operation; a fill may replace it). A note key is a capability name or `linkTypes.<type>`.
 */
export function describeCapabilities(
	capabilities: BackendCapabilities,
	fills: DeclaredFills,
	notes: Readonly<Record<string, string>> = {}
): CapabilityRow[] {
	const rows: CapabilityRow[] = [];
	const known = new Set<string>([
		...BACKEND_CAPABILITY_NAMES,
		'linkTypes.blockedBy',
		'linkTypes.duplicateOf',
		'linkTypes.causedBy',
	]);
	for (const key of Object.keys(notes)) {
		if (!known.has(key)) {
			throw new Error(
				`The storage plugin describes "${key}", which is not a capability (a bug of the plugin; capabilities: ${[...known].join(', ')})`
			);
		}
	}
	const viaFill = (key: string, fallback: CapabilityRow): CapabilityRow => {
		const fill = fills[key];
		if (fill === undefined) {
			const note = notes[key];
			return note === undefined ? fallback : { capability: fallback.capability, state: 'partial', detail: note };
		}
		const quality = techniquesOf(key)?.[fill.use] ?? 'exact';
		return {
			capability: fallback.capability,
			state: 'emulated',
			detail: `via ${emulated(fill)} (${quality}, fidelity ${fill.fidelity})`,
		};
	};
	for (const name of BACKEND_CAPABILITY_NAMES) {
		if (name === 'linkTypes') {
			const stored = capabilities.linkTypes;
			const all = ['blockedBy', 'duplicateOf', 'causedBy'];
			if (all.every(type => (stored as readonly string[]).includes(type))) {
				rows.push({ capability: 'linkTypes', state: 'native', detail: stored.join(', ') });
				continue;
			}
			for (const type of [...all].sort()) {
				const has = (stored as readonly string[]).includes(type);
				rows.push(
					viaFill(`linkTypes.${type}`, {
						capability: `linkTypes.${type}`,
						state: has ? 'native' : 'unsupported',
						detail: has ? 'stored' : 'not stored',
					})
				);
			}
			continue;
		}
		const value = capabilities[name];
		const lacking = name in UNSUPPORTED && UNSUPPORTED[name] === value;
		rows.push(
			viaFill(name, { capability: name, state: lacking ? 'unsupported' : 'native', detail: detailOf(value) })
		);
	}
	return rows;
}

/** Every `tokenEnv` / `tokenFile` found in the options (any depth), with its dotted key under `storage`. */
export function collectTokenKeys(
	options: unknown,
	prefix = 'storage.options'
): Array<{ key: string; source: 'env' | 'file'; name: string }> {
	if (typeof options !== 'object' || options === null || Array.isArray(options)) return [];
	const found: Array<{ key: string; source: 'env' | 'file'; name: string }> = [];
	for (const [key, value] of Object.entries(options)) {
		if ((key === 'tokenEnv' || key === 'tokenFile') && typeof value === 'string') {
			found.push({ key: `${prefix}.${key}`, source: key === 'tokenEnv' ? 'env' : 'file', name: value });
		} else {
			found.push(...collectTokenKeys(value, `${prefix}.${key}`));
		}
	}
	return found;
}

export function fillRows(resolvedStorage: ResolvedStorage): FillRow[] {
	return Object.entries(resolvedStorage.fills).map(([capability, fill]) => ({
		capability,
		technique: fill.use,
		fidelity: fill.fidelity,
		quality: techniquesOf(capability)?.[fill.use] ?? 'exact',
	}));
}

/**
 * The storage of a project as the config selects it. Throws the config errors (a ConfigSchemaError naming the file and the key)
 * exactly as opening the project would.
 */
export function showStorage(target: StorageTarget): StorageReport {
	const { resolvedStorage } = loadProjectSetup(target.storage, {
		globalConfigDir: target.globalConfigDir,
		registry: target.registry,
		...(target.ownLayer === undefined ? {} : { ownLayer: target.ownLayer }),
	});
	const env = target.env ?? process.env;
	return {
		project: target.project,
		source: resolvedStorage.source,
		declared: resolvedStorage.declared,
		type: resolvedStorage.type,
		ref: resolvedStorage.ref,
		kind: resolvedStorage.plugin.backendKind,
		summary: resolvedStorage.plugin.describe().summary,
		fidelity: resolvedStorage.fidelity,
		fills: fillRows(resolvedStorage),
		options: resolvedStorage.options,
		tokens: tokenRows(resolvedStorage, env),
		...(resolvedStorage.subs === undefined
			? {}
			: {
					subStorages: Object.entries(resolvedStorage.subs).map(([slot, sub]) => ({
						slot,
						type: sub.type,
						ref: sub.ref,
						kind: sub.plugin.backendKind,
						summary: sub.plugin.describe().summary,
						fidelity: sub.fidelity,
						fills: fillRows(sub),
						options: sub.options,
						capabilities: describeCapabilities(
							sub.plugin.capabilitiesFor?.({}, sub.options) ?? sub.plugin.capabilities,
							sub.fills,
							sub.plugin.capabilityNotes
						),
					})),
				}),
		capabilities: describeCapabilities(
			resolvedStorage.plugin.capabilitiesFor?.({}, resolvedStorage.options, subStorageViews(resolvedStorage)) ??
				resolvedStorage.plugin.capabilities,
			resolvedStorage.fills,
			resolvedStorage.plugin.capabilityNotes
		),
		dataDir: target.storage.dataDir,
	};
}

function tokenRows(resolvedStorage: ResolvedStorage, env: NodeJS.ProcessEnv): TokenRow[] {
	return collectTokenKeys(resolvedStorage.options).map(token => ({
		...token,
		...(token.source === 'env' ? { present: (env[token.name] ?? '') !== '' } : {}),
	}));
}
