// The registry as the FALLBACK source of `peer` and `project` of the `machine` transport of a remote strategy: the project registry says,
// for a project, where the same project lives on another machine (`project remote set <ref> --machine <uuid> --id <id>`, read only here).
// An option written in the project's config.yml always wins; only a missing one is filled from the registry. Nothing is guessed: no
// config and no registry value is a loud configuration error, a malformed registry value is the SDK's problem with its fix.
//
// Lives outside plugins/<id>/ on purpose: only task-service itself reads the registry (NO_PROJECT_SDK_OUTSIDE_SERVICE); the transport
// plugin only ever sees the finished options.
import { StrategyConfigError } from '../strategy/strategyConfig.js';
import type { StrategySection } from '../strategy/strategyConfig.js';
import type { TaskStorage } from './storage.js';

const REMOTE_TYPES = ['remote', 'plugins.remote.default'];
const MACHINE_TYPES = ['machine', 'plugins.machine.default'];
/** The options of the transport that the registry can fill, with the field of the registry entry that fills each. */
const FILLED = [
	{ option: 'peer', from: 'machine' },
	{ option: 'project', from: 'id' },
] as const;

export type FilledOption = (typeof FILLED)[number]['option'];

function isMapping(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The fix of a missing or malformed value: the config keys, or the registry command. */
const SET_REMOTE_FIX =
	'Give the values in the config.yml of this project (strategy.options.transport.options.peer and .project), or register them once: project remote set <project> --machine <machine uuid> --id <project id on that machine>';

/**
 * The section with the missing `peer` / `project` of a machine transport filled from the registry, and the names of the options that
 * came from there. A section that is not a remote strategy over the `machine` transport is returned untouched, whatever the registry
 * holds (a registry `remote` on a project that stores its tasks otherwise is not an error: it only says where its twin lives).
 */
export function applyRegistryRemote(
	section: StrategySection | undefined,
	source: string,
	storage: Pick<TaskStorage, 'registryRemote'>
): { section: StrategySection | undefined; fromRegistry: FilledOption[] } {
	const untouched = { section, fromRegistry: [] as FilledOption[] };
	if (section === undefined || section.type === undefined || !REMOTE_TYPES.includes(section.type)) return untouched;
	const transport = section.options['transport'];
	if (!isMapping(transport) || typeof transport['type'] !== 'string' || !MACHINE_TYPES.includes(transport['type'])) {
		return untouched;
	}
	const rawOptions = transport['options'];
	// A transport `options` that is not a mapping is the plugin's to refuse (its message names the key).
	if (rawOptions !== undefined && !isMapping(rawOptions)) return untouched;
	const written = rawOptions ?? {};
	const missing = FILLED.filter(entry => written[entry.option] === undefined);
	if (missing.length === 0) return untouched;

	const registry = storage.registryRemote;
	const path = 'strategy.options.transport.options';
	if (registry !== undefined && 'problem' in registry) {
		throw new StrategyConfigError(
			source,
			`${path}.${missing[0]!.option}`,
			`not written here, and the registry entry of this project has a malformed remote: ${registry.problem}`,
			SET_REMOTE_FIX
		);
	}
	if (registry === undefined) {
		const names = missing.map(entry => entry.option).join(' and ');
		throw new StrategyConfigError(
			source,
			`${path}.${missing[0]!.option}`,
			`required (${names} of the machine transport: not written here, and the registry has no remote for this project)`,
			SET_REMOTE_FIX
		);
	}
	const filled: Record<string, unknown> = { ...written };
	for (const entry of missing) filled[entry.option] = registry[entry.from];
	return {
		section: { ...section, options: { ...section.options, transport: { ...transport, options: filled } } },
		fromRegistry: missing.map(entry => entry.option),
	};
}
