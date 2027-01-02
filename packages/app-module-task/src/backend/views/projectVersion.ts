// The version of a whole project, behind the live task, list and tree pages (GET /events).
import { createHash } from 'node:crypto';

import { leaseView } from './taskFieldViews.js';
import { listBoardTasks } from '../board/boardView.js';
import type { OpenedProject } from '../projects/projects.js';

/**
 * A short stable text that changes when any task of the project changes: every field of every task summary (`updatedAt` moves
 * with each change, comments included), a lease that ran out, and the statuses, types and priorities of the config.
 */
export async function projectVersion(ctx: OpenedProject): Promise<string> {
	const tasks = await listBoardTasks(ctx);
	const now = new Date();
	const lines = [...tasks]
		.sort((a, b) => a.id.localeCompare(b.id))
		.map(task => JSON.stringify([task, leaseView(task, now).leaseExpired ?? '']));
	const config = JSON.stringify([ctx.config.statuses, ctx.config.types, ctx.config.priorities]);
	return createHash('sha256')
		.update([config, ...lines].join('\n'))
		.digest('hex')
		.slice(0, 16);
}
