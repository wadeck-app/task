// `task migrate` over two projects of the shared registry: opens each project the way every command does (its own config chooses the
// backend), hands the two backends to the engine, and releases both. Registering, moving and removing projects belongs to the project
// CLI, so a project that is not registered is not a source nor a target.
import { NO_TRAITS } from '@wadeck-app/task-core';

import type { TaskServiceContext } from '../../context/context.js';
import { openResolvedProject } from '../../context/openContext.js';
import type { TaskPluginRegistry } from '../../plugins/kinds.js';
import { projectFactsOf } from '../../projects/projectConfig.js';
import { subStorageViews } from '../../storage/storageResolve.js';
import type { ResolvedProject } from '../../projects/resolveProject.js';
import { assertDifferentHolders, assertNotDistributed, settleCapabilities } from '../plan/holder.js';
import { MigrationRefusedError } from '../migrateErrors.js';
import { runMigration } from './migrateRun.js';
import type { RunMigrationInput } from './migrateRun.js';
import type { MigrationEndpoint, MigrationOptions, MigrationProgress, MigrationResult } from '../migrateTypes.js';

export interface MigrateProjectsInput {
	from: ResolvedProject;
	to: ResolvedProject;
	options: MigrationOptions;
	/** The command that continues a stopped run (the CLI builds it from what was typed). */
	resumeCommand: string;
	onProgress?: (progress: MigrationProgress) => void;
	/** Global config directory (global hooks and defaults). Default: the config loader's own. */
	globalConfigDir?: string;
	registry?: TaskPluginRegistry;
	/** The environment plugins read tokens from. Default `process.env`. */
	env?: NodeJS.ProcessEnv;
	/** Tests: clock, pid and process check of the engine. */
	engine?: Pick<RunMigrationInput, 'now' | 'pid' | 'isAlive'>;
}

function endpointOf(ctx: TaskServiceContext, resolved: ResolvedProject): MigrationEndpoint {
	const resolvedStorage = ctx.resolvedStorage;
	if (resolvedStorage === undefined) throw new Error('internal error: the context of a project has no storage');
	const facts = projectFactsOf(ctx.config);
	return {
		project: {
			id: resolved.id,
			name: resolved.name,
			...(resolved.path === undefined ? {} : { path: resolved.path }),
		},
		backend: ctx.store,
		facts,
		traits:
			resolvedStorage.plugin.traitsFor?.(
				resolvedStorage.options,
				resolvedStorage.fills,
				facts,
				subStorageViews(resolvedStorage)
			) ?? NO_TRAITS,
		takeNotices: () => ctx.takeNotices?.() ?? [],
	};
}

function locationOf(ctx: TaskServiceContext): string | undefined {
	return ctx.resolvedStorage?.plugin.locationOf?.(ctx.resolvedStorage.options, subStorageViews(ctx.resolvedStorage));
}

/**
 * Migrates every task of `from` into `to`. Throws what the engine throws when it cannot start (MigrationRefusedError,
 * MigrationStateError), a ConfigSchemaError naming the config file of a project that does not load, and the errors of the registry.
 * Everything that happens once the run has started is in the result.
 */
export async function migrateProjects(input: MigrateProjectsInput): Promise<MigrationResult> {
	const { from, to } = input;
	if (from.id === to.id) {
		throw new MigrationRefusedError(
			`the source and the target are the same project (${from.name})`,
			'Migrate between two registered projects: --from <source project> --to <other project>. Register the second with the project CLI: project add <dir>.'
		);
	}
	const open = {
		...(input.registry === undefined ? {} : { registry: input.registry }),
		...(input.env === undefined ? {} : { env: input.env }),
	};
	const contexts: TaskServiceContext[] = [];
	let result: MigrationResult | undefined;
	let failed = false;
	let failure: unknown;
	try {
		// The source is read as it is now: no cache.
		const source = openResolvedProject(from, input.globalConfigDir, { ...open, freshReads: true });
		contexts.push(source);
		const target = openResolvedProject(to, input.globalConfigDir, {
			...open,
		});
		contexts.push(target);
		assertNotDistributed(source, target);

		const sourceWhere = locationOf(source);
		if (sourceWhere !== undefined && sourceWhere === locationOf(target)) {
			throw new MigrationRefusedError(
				`the source (${from.name}) and the target (${to.name}) are the same repository: ${sourceWhere}`,
				'Migrate into a project whose storage points elsewhere (another repository, or the local files).'
			);
		}
		assertDifferentHolders(
			source,
			target,
			{ from, to },
			{ globalConfigDir: input.globalConfigDir, registry: input.registry, env: input.env }
		);
		await settleCapabilities(source);
		await settleCapabilities(target);
		result = await runMigration({
			source: endpointOf(source, from),
			target: endpointOf(target, to),
			journalDir: to.storage.dataDir,
			options: input.options,
			resumeCommand: input.resumeCommand,
			...(input.onProgress === undefined ? {} : { onProgress: input.onProgress }),
			...input.engine,
		});
	} catch (error) {
		failed = true;
		failure = error;
	}

	// Both projects are released whatever happened; a release that fails is said, it never hides the result or the error.
	const releaseWarnings: string[] = [];
	for (const ctx of contexts) {
		try {
			await ctx.dispose?.();
		} catch (error) {
			releaseWarnings.push(
				`could not release the storage of project ${ctx.project.name}: ${error instanceof Error ? error.message : String(error)}`
			);
		}
	}
	if (failed || result === undefined) throw failure;
	return releaseWarnings.length === 0 ? result : { ...result, warnings: [...result.warnings, ...releaseWarnings] };
}
