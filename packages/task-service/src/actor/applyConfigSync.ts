// The receiving side of `task config sync`: only the listed keys of the project's own config.yml change, every other byte stays,
// the whole resulting config and the existing tasks are checked before the write, and the old file is kept.
import * as fs from 'node:fs';

import { ConfigSchemaError, writeFileAtomic } from '@wadeck-app/project-sdk';
import { SHAREABLE_CONFIG_KEYS, TaskConfigLoader, replaceConfigSections } from '@wadeck-app/task-core';
import type { ShareableConfig, TaskSummary } from '@wadeck-app/task-core';

import type { TaskServiceContext } from '../context/context.js';
import { loadProjectSetup } from '../projects/projectConfig.js';
import { ownConfigFile } from '../projects/storage.js';
import { ActorRefusedError } from './actorInput.js';
import { unwrapLayer } from './actorProject.js';

export const SYNC_BACKUP_SUFFIX = '.before-sync';

function readText(file: string): string {
	try {
		return fs.readFileSync(file, 'utf8');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
		throw error;
	}
}

/** The tasks that would hold a value `config` does not list; undefined when none. Asked by the sender too. */
export function describeOrphans(
	tasks: readonly TaskSummary[],
	config: Pick<TaskServiceContext['config'], 'statuses' | 'types' | 'priorities'>
): string | undefined {
	const orphans = tasks.flatMap(task => {
		const problems = [
			...(config.statuses.includes(task.status) ? [] : [`status ${task.status}`]),
			...(task.type === undefined || config.types.length === 0 || config.types.includes(task.type)
				? []
				: [`type ${task.type}`]),
			...(task.priority === undefined || config.priorities.includes(task.priority)
				? []
				: [`priority ${task.priority}`]),
		];
		return problems.length === 0 ? [] : [`${task.id} (${problems.join(', ')})`];
	});
	return orphans.length === 0
		? undefined
		: `${orphans.length} task(s) would hold a value the new config does not list: ${orphans.slice(0, 5).join('; ')}`;
}

/** Answers what changed; nothing is written when the node already holds the same. */
export async function applyConfigSync(ctx: TaskServiceContext, config: ShareableConfig): Promise<string> {
	const file = ownConfigFile(ctx.storage);
	const current = TaskConfigLoader.readConfigFile(file) ?? {};
	const changes: Record<string, unknown> = {};
	for (const key of SHAREABLE_CONFIG_KEYS) {
		if (JSON.stringify((current as Record<string, unknown>)[key]) !== JSON.stringify(config[key]))
			changes[key] = config[key];
	}
	const changed = Object.keys(changes);
	if (changed.length === 0) return 'config already in sync';

	const before = readText(file);
	const after = replaceConfigSections(before, changes);
	const values: Record<string, unknown> = { ...(current as Record<string, unknown>), ...changes };
	for (const key of changed) if (values[key] === undefined) delete values[key];
	const ownLayer = { name: file, values: unwrapLayer(file, values) };
	// A result this node cannot load (statusMap of a forge, a board naming an unknown status...) is refused: the same message would
	// fail the same way at every redelivery and block the queue.
	let result: ReturnType<typeof loadProjectSetup>['config'];
	try {
		result = loadProjectSetup(ctx.storage, { ownLayer }).config;
	} catch (error) {
		if (!(error instanceof ConfigSchemaError)) throw error;
		throw new ActorRefusedError(`config not synced, this machine cannot load the result: ${error.message}`);
	}

	const orphans = describeOrphans(await ctx.store.list(), result);
	if (orphans !== undefined) throw new ActorRefusedError(`config not synced, ${orphans}`);
	writeFileAtomic(`${file}${SYNC_BACKUP_SUFFIX}`, before);
	writeFileAtomic(file, after);
	return `config synced: changed ${changed.join(', ')} (old file: config.yml${SYNC_BACKUP_SUFFIX})`;
}
