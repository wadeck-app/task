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

/**
 * `{ taskKey: 'TASK-12' }` for the payload of an event about this task, `{}` when it has no key (project without key, unnumbered local
 * task, remote, migrating): the property is then absent, never undefined or null.
 */
export function taskKeyField(
	ctx: { project: { key?: string }; store: { kind: string } },
	task: { id: string; number?: number }
): { taskKey?: string } {
	const key = taskKeyOf(ctx, task);
	return key === undefined ? {} : { taskKey: key };
}

/**
 * The name a person reads for a task: `TASK-12 (3f9a1c2b)` with a key, else the id alone. On github / gitlab the key already holds the
 * id (`TASK-12`, id 12): the key alone.
 */
export function taskLabel(ctx: TaskServiceContext, task: { id: string; number?: number }): string {
	const key = taskKeyOf(ctx, task);
	if (key === undefined) return task.id;
	return ctx.store.kind === 'local' ? `${key} (${task.id})` : key;
}
