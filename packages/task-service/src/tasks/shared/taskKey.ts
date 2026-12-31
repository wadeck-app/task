import type { TaskServiceContext } from '../../context/context.js';
import { taskHolderOf, taskKeyOf } from '../../context/keyResolution.js';
import type { KeyedStore } from '../../context/keyResolution.js';

/**
 * A task as an answer shows it: `taskKey` ALWAYS (`TASK-12` with a project key, a number and local / forge storage, else the task id).
 * One name everywhere (events, JSON): the first release's `key` property was renamed to it (user decision 2026-12-21).
 */
export type Keyed<T> = T & { taskKey: string };

/** `{ taskKey: 'TASK-12' | <id> }` for any answer naming a task by `taskId` (claim, comment, attach...). */
export function taskKeyOnly(ctx: TaskServiceContext, task: { id: string; number?: number }): { taskKey: string } {
	return { taskKey: taskKeyOf(ctx, task) ?? task.id };
}

/** The row with `taskKey` right after `id`; the rest of the row as it was. */
export function withTaskKey<T extends { id: string; number?: number }>(ctx: TaskServiceContext, row: T): Keyed<T> {
	const key = taskKeyOf(ctx, row);
	const { id, ...rest } = row;
	return { id, taskKey: key ?? id, ...rest } as unknown as Keyed<T>;
}

/**
 * `{ taskKey }` for the payload of an event about this task, ALWAYS present (user decision): `TASK-12` when the task has a key, else its id
 * (project without key, unnumbered local task, migrating). A consumer can always show or cite `taskKey`.
 */
export function taskKeyField(
	ctx: { project: { key?: string }; store: KeyedStore },
	task: { id: string; number?: number }
): { taskKey: string } {
	return { taskKey: taskKeyOf(ctx, task) ?? task.id };
}

/**
 * The name a person reads for a task: `TASK-12 (3f9a1c2b)` with a key, else the id alone. On github / gitlab the key already holds the
 * id (`TASK-12`, id 12): the key alone.
 */
export function taskLabel(ctx: TaskServiceContext, task: { id: string; number?: number }): string {
	const key = taskKeyOf(ctx, task);
	if (key === undefined) return task.id;
	return taskHolderOf(ctx).kind === 'local' ? `${key} (${task.id})` : key;
}

/** A tree node and all its descendants, each with `taskKey` (see {@link withTaskKey}). */
export function withTaskKeyTree<T extends { id: string; number?: number; children: T[] }>(
	ctx: TaskServiceContext,
	node: T
): Keyed<T> {
	return withTaskKey(ctx, { ...node, children: node.children.map(child => withTaskKeyTree(ctx, child)) }) as Keyed<T>;
}
