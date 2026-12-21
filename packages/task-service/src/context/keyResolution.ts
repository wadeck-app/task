import { TaskNotFoundError } from '@wadeck-app/task-core';
import type { TaskBackend } from '@wadeck-app/task-core';

import { TasksNotNumberedError } from '../errors.js';

/**
 * The project number in `text` when it is a reference of the form `<KEY>-<n>` for this project key (case-insensitive key, n a whole
 * number from 1), else undefined: the text is then an id or an id prefix, resolved as before.
 */
export function taskNumberOf(projectKey: string, text: string): number | undefined {
	const match = /^(.+)-(\d+)$/.exec(text.trim());
	if (match === null || match[1]!.toUpperCase() !== projectKey.toUpperCase()) return undefined;
	const number = Number(match[2]);
	return Number.isSafeInteger(number) && number >= 1 ? number : undefined;
}

/** Storages whose task id IS the provider number (issue number / iid): `<KEY>-<n>` names the task whose id is the string n. */
const FORGE_KINDS: readonly string[] = ['github', 'gitlab'];

/**
 * The backend of a project whose `findByPrefix` and `resolve` also accept `<KEY>-<n>`.
 * - LOCAL: the task whose number is n. A number nobody has is a TaskNotFoundError naming the reference; when no task of the project
 *   has a number at all, a TasksNotNumberedError with the fix (see `TaskStore.numberTasks`).
 * - github / gitlab: the task whose id is the string n (the provider number); the forge answers or says not found, no counter.
 * - remote, migrating: the backend is returned as it is (their own ids; the server of a remote project decides what it accepts).
 * Every other method, and every text that is not that form, goes to the backend untouched.
 */
export function withKeyResolution(
	backend: TaskBackend,
	projectKey: string | undefined,
	projectName?: string
): TaskBackend {
	if (projectKey === undefined) return backend;
	const forge = FORGE_KINDS.includes(backend.kind);
	if (backend.kind !== 'local' && !forge) return backend;
	const key = projectKey;
	const idOf = async (text: string): Promise<string> => {
		const number = taskNumberOf(key, text);
		if (number === undefined) return text;
		if (forge) return String(number);
		const tasks = await backend.list();
		const found = tasks.find(task => task.number === number);
		if (found === undefined) {
			if (tasks.length > 0 && tasks.every(task => task.number === undefined)) {
				throw new TasksNotNumberedError(text.trim(), key, projectName);
			}
			throw new TaskNotFoundError(text.trim());
		}
		return found.id;
	};
	return new Proxy(backend, {
		get(target, property) {
			if (property === 'findByPrefix' || property === 'resolve') {
				return async (text: string) => target[property](await idOf(text));
			}
			return Reflect.get(target, property) as unknown;
		},
	});
}

/**
 * `TASK-12` for a task of a project with a key: a local task needs a number; a github / gitlab task is `<key>-<id>` (its id is the
 * provider number). Undefined otherwise (no key, unnumbered local task, remote, migrating).
 */
export function taskKeyOf(
	ctx: { project: { key?: string }; store: { kind: string } },
	task: { id?: string; number?: number }
): string | undefined {
	const { key } = ctx.project;
	if (key === undefined) return undefined;
	if (ctx.store.kind === 'local') return task.number === undefined ? undefined : `${key}-${task.number}`;
	if (FORGE_KINDS.includes(ctx.store.kind) && task.id !== undefined && /^[1-9]\d*$/.test(task.id))
		return `${key}-${task.id}`;
	return undefined;
}
