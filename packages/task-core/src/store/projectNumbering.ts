import { TaskStore } from './TaskStore.js';
import type { TaskStoreOptions } from './TaskStore.js';
import type { NumberingRow } from './numbering.js';

/** The plan of the numbering of a local project, and how many of its tasks are numbered already. */
export interface ProjectNumberingPlan {
	/** The tasks that would be numbered, in the order they get their number. Empty: nothing to number. */
	rows: NumberingRow[];
	/** Tasks of the project that already have a number. */
	alreadyNumbered: number;
	total: number;
}

/**
 * The numbering `numberProjectTasks` would apply to the local project whose tasks live in `tasksDir`. Reads only: creates and writes
 * nothing, not even the lock. This is the entry point of the one-off numbering script (the `TaskStore` class stays inside task-core).
 */
export function planProjectNumbering(tasksDir: string, options: TaskStoreOptions = {}): ProjectNumberingPlan {
	const { rows, total } = new TaskStore(tasksDir, options).planNumbering();
	return { rows, alreadyNumbered: total - rows.length, total };
}

/**
 * Numbers the local project whose tasks live in `tasksDir` only when it needs it (no counter yet, or a task without number): a
 * numbered project costs one index read. Called when a project that has a key is opened. Returns how many tasks it numbered.
 */
export function ensureProjectNumbered(tasksDir: string, options: TaskStoreOptions = {}): number {
	return new TaskStore(tasksDir, options).ensureNumbered();
}

/**
 * Numbers the local project whose tasks live in `tasksDir`, in creation order, under the project write lock (`TaskStore.numberTasks`).
 * Idempotent. Returns how many tasks it numbered.
 */
export function numberProjectTasks(tasksDir: string, options: TaskStoreOptions = {}): number {
	return new TaskStore(tasksDir, options).numberTasks();
}
