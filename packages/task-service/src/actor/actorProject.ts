// Which project of this node a message is for, and the storage it is written to.
import { defaultRegistryDir, isReplicationOn, loadRegistry } from '@wadeck-app/project-sdk';
import { TaskConfigLoader, UnsupportedByBackendError } from '@wadeck-app/task-core';

import type { TaskServiceContext } from '../context/context.js';
import { openResolvedProject } from '../context/openContext.js';
import { resolveProjectReference } from '../projects/resolveProject.js';
import type { ResolvedProject } from '../projects/resolveProject.js';
import { ownConfigFile } from '../projects/storage.js';
import { readStorageKey } from '../projects/storageKey.js';
import { StorageConfigError, parseStorageSection } from '../storage/storageConfig.js';

export type ActorProjectLookup =
	| { kind: 'found'; project: ResolvedProject }
	/** The registry was read and holds other projects, but not this one. */
	| { kind: 'missing'; registryDir: string }
	| { kind: 'unavailable'; registryDir: string; reason: string };

/** The project whose registry name is EXACTLY `name` (no id, alias, prefix or other case). */
export function findActorProject(name: string, env: NodeJS.ProcessEnv): ActorProjectLookup {
	const registryDir = defaultRegistryDir(env);
	const unavailable = (reason: string): ActorProjectLookup => ({
		kind: 'unavailable',
		registryDir,
		reason: `the project registry at ${registryDir} ${reason}`,
	});
	try {
		const { projects } = loadRegistry(registryDir);
		// A missing registry reads as empty: nothing is "not registered" until a real one was read.
		if (projects.length === 0) {
			return unavailable('lists no project (missing, empty, or the environment points elsewhere)');
		}
		const [match, other] = projects.filter(project => project.name === name);
		if (match === undefined) {
			// A replicated registry may receive this write before the `project add`: kept and redelivered, never dropped.
			return isReplicationOn(registryDir)
				? unavailable(`has no project named "${name}" yet: it is replicated, so the project may still be on its way`)
				: { kind: 'missing', registryDir };
		}
		if (other !== undefined) return unavailable(`holds two projects named "${name}": rename one with the project CLI`);
		return { kind: 'found', project: resolveProjectReference(match.id, env) };
	} catch (error) {
		return unavailable(`cannot be read: ${error instanceof Error ? error.message : String(error)}`);
	}
}

/** The storage type a project writes in its own config to take messages. */
const DISTRIBUTION_TYPE = 'allowlist-distribute';
/** Above this the wrapped section is not repeated in the fix: the reason of an answer is bounded. */
const HINT_SECTION_MAX = 200;

/** The project's own config does not opt in to the actor: nothing is written. */
export class ActorNotOptedInError extends StorageConfigError {
	constructor(file: string, path: string, problem: string, wrapped: unknown) {
		const json = JSON.stringify(wrapped);
		const inner = json.length > HINT_SECTION_MAX ? '<the current storage section>' : json;
		super(
			file,
			path,
			problem,
			`Write there: storage: {"type":"${DISTRIBUTION_TYPE}","options":{"storage":${inner}}}. The writes of the project are then sent to every machine.`
		);
		this.name = 'ActorNotOptedInError';
	}
}

const isMapping = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The project's OWN config as the actor opens it: `storage` replaced by what the wrapper wraps (nothing = local). Anything but
 * an exact `{ type: allowlist-distribute, options: { storage? } }` is refused.
 */
export function unwrapLayer(file: string, content: object): Record<string, unknown> {
	const { values } = readStorageKey(file, content as Record<string, unknown>);
	const { storage: section, ...others } = values;
	// Structure and secrets first: a refusal below repeats the section.
	const parsed = parseStorageSection(file, section);
	const raw = isMapping(section) ? section : {};
	const options = isMapping(raw['options']) ? raw['options'] : {};
	const refuse = (path: string, problem: string, wrapped: unknown): never => {
		throw new ActorNotOptedInError(file, path, problem, wrapped);
	};
	if (parsed?.type !== DISTRIBUTION_TYPE) {
		return refuse(
			'storage.type',
			`the actor writes only a project whose storage is ${DISTRIBUTION_TYPE} (found ${parsed?.type ?? 'none, that is local'})`,
			section ?? { type: 'local' }
		);
	}
	const inner = options['storage'];
	const wrapped = inner ?? { type: 'local' };
	const extra = [
		...Object.keys(raw).filter(key => key !== 'type' && key !== 'options'),
		...Object.keys(options).filter(key => key !== 'storage').map(key => `options.${key}`),
	];
	if (extra.length > 0) {
		return refuse(`storage.${extra[0]}`, `${DISTRIBUTION_TYPE} takes options.storage only`, wrapped);
	}
	if (!isMapping(inner) || inner['type'] === DISTRIBUTION_TYPE) {
		// Required, as for the commands: an absent block is never read as local.
		return refuse('storage.options.storage', `options.storage must be the storage section ${DISTRIBUTION_TYPE} wraps`, { type: 'local' });
	}
	return { ...others, storage: inner };
}

/**
 * The storage an actor writes to is the one the `allowlist-distribute` wrapper wraps, never the wrapper, and a project that did not
 * opt in is never written.
 */
export function openWrappedStorage(project: ResolvedProject, env: NodeJS.ProcessEnv): TaskServiceContext {
	const file = ownConfigFile(project.storage);
	return openResolvedProject(project, undefined, { env, ownLayer: { name: file, values: unwrapLayer(file, TaskConfigLoader.readConfigFile(file) ?? {}) } });
}

/** A redelivery is only safe on a storage that takes an imposed id, time and author. */
export function requireImposedStamps(ctx: TaskServiceContext): void {
	if (ctx.store.capabilities.imposedStamps === true) return;
	throw new UnsupportedByBackendError(
		ctx.store.kind,
		'actor writes',
		'imposedStamps',
		`The ${ctx.store.kind} storage of "${ctx.project.name}" has no imposedStamps: give the project a storage that declares it (local).`
	);
}

/** The names of the environment variables the storage of a project reads its tokens from. */
export function tokenVariablesOf(ctx: TaskServiceContext): string[] {
	const found: string[] = [];
	const walk = (value: unknown): void => {
		if (typeof value !== 'object' || value === null) return;
		for (const [key, item] of Object.entries(value)) {
			if (key === 'tokenEnv' && typeof item === 'string') found.push(item);
			else walk(item);
		}
	};
	walk(ctx.resolvedStorage?.options);
	return [...new Set(found)];
}
