import type { TaskServiceContext } from '../context/context.js';
import { taskKeyOf } from '../context/keyResolution.js';

/** A task as an answer shows it: `key` (`TASK-12`) only for a task of a local project with a key and a number, never null. */
export type Keyed<T> = T & { key?: string };

/**
 * The row with `key` right after `id` when the project has a key, the task a number and the storage is local; the same row
 * otherwise (no `key` property at all).
 */
export function withTaskKey<T extends { id: string; number?: number }>(ctx: TaskServiceContext, row: T): Keyed<T> {
	const key = taskKeyOf(ctx, row);
	if (key === undefined) return row;
	const { id, ...rest } = row;
	return { id, key, ...rest } as unknown as Keyed<T>;
}

/** The name a person reads for a task: `TASK-12 (3f9a1c2b)` with a key, else the id alone. */
export function taskLabel(ctx: TaskServiceContext, task: { id: string; number?: number }): string {
	const key = taskKeyOf(ctx, task);
	return key === undefined ? task.id : `${key} (${task.id})`;
}
