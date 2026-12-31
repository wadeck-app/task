// `task storage check`: validates the project's storage configuration end to end and reports every finding as a line with its
// fix. A config problem is a line (never a throw), so the command can print it in the block it prints everything else in.
import { peerOpener } from '../context/openContext.js';
import { describeError } from '../describeError.js';
import { createBuiltinRegistry } from '../plugins/builtinPlugins.js';
import type { CheckLine, ProjectFacts, StorageInstance } from '../plugins/kinds.js';
import { listKnownProjects } from '../projects/knownProjects.js';
import { loadProjectSetup, projectFactsOf } from '../projects/projectConfig.js';
import type { SharedConfig } from '../projects/projectConfig.js';
import { storageWarnings } from './nodeState.js';
import { techniquesOf } from './storageFills.js';
import { collectTokenKeys, fillRows, showStorage } from './storageReport.js';
import type { StorageReport, StorageTarget } from './storageReport.js';
import { createStorageInstance } from './storageInstance.js';
import { taskLogWriter } from './storageLog.js';
import { tasksDirOf } from '../projects/storage.js';
import { checkTokenEnv, checkTokenFile } from './tokenCheck.js';
import type { ResolvedStorage } from './storageResolve.js';

export interface StorageCheck {
	/** True when no line is an error (warnings do not fail the check). */
	ok: boolean;
	errors: number;
	warnings: number;
	lines: CheckLine[];
	/** The storage as `show` reports it; absent when the config could not be used. */
	report?: StorageReport;
}

function summarize(lines: CheckLine[], report?: StorageReport): StorageCheck {
	const errors = lines.filter(line => line.status === 'error').length;
	const warnings = lines.filter(line => line.status === 'warn').length;
	return { ok: errors === 0, errors, warnings, lines, ...(report === undefined ? {} : { report }) };
}

/** The warnings of the fills of a storage and of the storages it holds (text prefixed with the slot of a held one). */
function fillWarnings(resolvedStorage: ResolvedStorage, slot?: string): CheckLine[] {
	const own = ownFillWarnings(resolvedStorage, slot === undefined ? '' : `${slot}: `);
	return [
		...own,
		...Object.entries(resolvedStorage.subs ?? {}).flatMap(([name, sub]) =>
			fillWarnings(sub, slot === undefined ? name : `${slot}.${name}`)
		),
	];
}

function ownFillWarnings(resolvedStorage: ResolvedStorage, prefix: string): CheckLine[] {
	return fillRows(resolvedStorage)
		.filter(fill => fill.quality !== 'exact')
		.map(fill => {
			const exact = Object.entries(techniquesOf(fill.capability) ?? {})
				.filter(
					([technique, quality]) =>
						quality === 'exact' &&
						(resolvedStorage.plugin.fillTechniques[fill.capability] ?? []).includes(technique)
				)
				.map(([technique]) => technique);
			return {
				name: 'fills',
				status: 'warn' as const,
				text: `${prefix}${fill.capability} is emulated via ${fill.technique} (${fill.quality}): edits made on the forge may overwrite it`,
				fix:
					exact.length === 0
						? 'Accepted by fidelity: degrade; no exact technique exists for this capability on this backend'
						: `Accepted by fidelity: degrade; use an exact technique (${exact.join(', ')}) to remove this warning`,
			};
		});
}

function tokenLines(resolvedStorage: ResolvedStorage, env: NodeJS.ProcessEnv): CheckLine[] {
	return collectTokenKeys(resolvedStorage.options).map(token =>
		token.source === 'env' ? checkTokenEnv(token.key, token.name, env) : checkTokenFile(token.key, token.name)
	);
}

/** Messages name a project by its registry name: two of them on one node and none is written. */
function sameNameLines(target: StorageTarget): CheckLine[] {
	const { name } = target.project;
	const same = listKnownProjects({ env: target.env ?? process.env }).projects.filter(p => p.name === name);
	if (same.length < 2) return [];
	return [
		{
			name: 'project-name',
			status: 'error',
			text: `${same.length} projects of this machine are named "${name}": no message can be applied to either`,
			fix: 'Rename one of them with the project CLI, the same name on every machine for the one that is shared.',
		},
	];
}

/** Opens the backend like a command would, asks the plugin for its lines, and always disposes what it opened. */
async function backendLines(
	resolvedStorage: ResolvedStorage,
	target: StorageTarget,
	facts: ProjectFacts
): Promise<CheckLine[]> {
	let instance: StorageInstance;
	try {
		instance = await createStorageInstance(resolvedStorage, {
			source: resolvedStorage.source,
			statuses: facts.statuses,
			types: facts.types,
			project: target.project,
			tasksDir: tasksDirOf(target.storage),
			dataDir: target.storage.dataDir,
			// A check never writes a task.
			writeFile: () => {
				throw new Error('storage check must not write');
			},
			env: target.env ?? process.env,
			fidelity: resolvedStorage.fidelity,
			fills: resolvedStorage.fills,
			log: taskLogWriter(),
			// A check never sends anything.
			distribution: {
				wait: true,
				configHash: () => '000000000000',
				findKeyedTask: () => undefined,
				checkKeyedCreate: () => undefined,
			},
			openPeer: peerOpener({
				globalConfigDir: target.globalConfigDir,
				registry: target.registry ?? createBuiltinRegistry(),
				env: target.env,
			}),
			...(target.memoryCache === true ? { memoryCache: true } : {}),
		});
	} catch (error) {
		const hint = describeError(error).hint;
		return [
			{
				name: 'backend',
				status: 'error',
				text: error instanceof Error ? error.message : String(error),
				...(hint === undefined ? {} : { fix: hint }),
			},
		];
	}
	try {
		return await instance.check();
	} catch (error) {
		return [
			{
				name: 'backend',
				status: 'error',
				text: `the check itself failed: ${error instanceof Error ? error.message : String(error)}`,
				fix: 'Run the command again; if it keeps failing, task cli logs shows the cause',
			},
		];
	} finally {
		await instance.dispose();
	}
}

/**
 * Checks the storage of a project. Never throws for a problem of the project: the config error, a missing token, an unreachable
 * backend are lines. Creates nothing and writes no task.
 */
export async function checkStorage(
	target: StorageTarget,
	/** `backend: false` leaves out the lines that ask the backend (a check that may send a write must not run in a dry run). */
	options: { backend?: boolean } = {}
): Promise<StorageCheck> {
	let resolvedStorage: ResolvedStorage;
	let report: StorageReport;
	let facts: ProjectFacts;
	let deprecations: string[];
	let shared: SharedConfig;
	try {
		const setup = loadProjectSetup(target.storage, {
			globalConfigDir: target.globalConfigDir,
			registry: target.registry,
			...(target.ownLayer === undefined ? {} : { ownLayer: target.ownLayer }),
		});
		resolvedStorage = setup.resolvedStorage;
		facts = projectFactsOf(setup.config);
		deprecations = setup.deprecations;
		shared = setup.shared;
		report = showStorage(target);
	} catch (error) {
		const { message, hint } = describeError(error);
		return summarize([
			{ name: 'config', status: 'error', text: message, ...(hint === undefined ? {} : { fix: hint }) },
		]);
	}
	const tokens = tokenLines(resolvedStorage, target.env ?? process.env);
	const lines: CheckLine[] = [
		{
			name: 'config',
			status: 'ok',
			text: `${resolvedStorage.source}: ${resolvedStorage.declared ? 'storage section valid' : 'no storage section, local by default'}`,
		},
		...deprecations.map(text => ({ name: 'config', status: 'warn' as const, text })),
		{
			name: 'storage',
			status: 'ok',
			text: `${resolvedStorage.type} (${resolvedStorage.ref}), fidelity ${resolvedStorage.fidelity}`,
		},
		...fillWarnings(resolvedStorage),
		...(resolvedStorage.plugin.submitsWrites === true
			? [...storageWarnings({ storage: target.storage, shareableConfig: shared }), ...sameNameLines(target)]
			: []),
		...tokens,
		...(options.backend === false ? [] : await backendLines(resolvedStorage, target, facts)),
	];
	return summarize(lines, report);
}
