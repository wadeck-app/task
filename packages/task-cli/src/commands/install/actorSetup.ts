// How to define the actor `task` on a machine: the commands with the absolute paths of THIS install. The delivering layer runs the
// program given there, so `task storage manifest` and `task storage check` print it.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveOwnBundlePath } from '@wadeck-app/shared-cli/resolveOwnBundlePath';
import type { CheckLine } from '@wadeck-app/task-service';

import { TASK_BUNDLE_NAME } from '../../release/TaskBundleName.js';

export const ACTOR_BUNDLE_NAME = 'task-actor.cjs';

export const ownTaskBundlePath = (): string => resolveOwnBundlePath(TASK_BUNDLE_NAME, fileURLToPath(import.meta.url));

/** The program of the actor: node, then the actor bundle next to task.cjs. */
export function actorProgram(execPath: string, bundlePath: string): [string, string] {
	return [execPath, path.join(path.dirname(bundlePath), ACTOR_BUNDLE_NAME)];
}

export const actorSetCommand = (program: string[]): string =>
	`machine actor set task -- ${program.map(word => `"${word}"`).join(' ')}`;

export function actorSetupLine(): CheckLine {
	const program = actorProgram(process.execPath, ownTaskBundlePath());
	const actor = program[1];
	const missing = fs.existsSync(actor)
		? ''
		: ` WARNING: ${actor} does not exist (a source checkout, or a damaged install): use the installed task.`;
	return {
		name: 'actor',
		status: missing === '' ? 'ok' : 'warn',
		text: `each machine needs the actor "task" ("task cli update" and "task cli register" define it; these paths are this machine's):${missing}`,
		fix: actorSetCommand(program),
	};
}
