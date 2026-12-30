// How to define the actor `task` on a machine: the commands with the absolute paths of THIS install. The delivering layer runs the
// program given there, so `task storage manifest` and `task storage check` print it.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveOwnBundlePath } from '@wadeck-app/shared-cli/resolveOwnBundlePath';
import type { CheckLine } from '@wadeck-app/task-service';

import { TASK_BUNDLE_NAME } from '../release/TaskBundleName.js';

const ACTOR_BUNDLE_NAME = 'task-actor.cjs';

export function actorSetupLine(): CheckLine {
	const bundle = resolveOwnBundlePath(TASK_BUNDLE_NAME, fileURLToPath(import.meta.url));
	const actor = path.join(path.dirname(bundle), ACTOR_BUNDLE_NAME);
	const program = `"${process.execPath}" "${actor}"`;
	const missing = fs.existsSync(actor)
		? ''
		: ` WARNING: ${actor} does not exist (a source checkout, or a damaged install): use the installed task.`;
	return {
		name: 'actor',
		status: missing === '' ? 'ok' : 'warn',
		text: `define the actor "task" on each machine, with the paths of that machine (these are this one's):${missing}`,
		fix: `machine admin actor set <machine> task -- ${program} (on a machine in local policy mode: machine policy actor set task -- ${program})`,
	};
}
