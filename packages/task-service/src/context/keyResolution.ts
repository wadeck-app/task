import { TaskNotFoundError } from '@wadeck-app/task-core';
import type { TaskBackend } from '@wadeck-app/task-core';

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

/**
 * The backend of a LOCAL project whose `findByPrefix` and `resolve` also accept `<KEY>-<n>`: the task whose number is n. A number nobody
 * has is a TaskNotFoundError naming the reference (a project not numbered yet has none, see `TaskStore.numberTasks`). Every other
 * method, and every text that is not that form, goes to the backend untouched. Any other storage (forges, remote, migrating) keeps its
 * own ids: the backend is returned as it is, and no key is ever built for it.
 */
export function withKeyResolution(backend: TaskBackend, projectKey: string | undefined): TaskBackend {
	if (projectKey === undefined || backend.kind !== 'local') return backend;
	const key = projectKey;
	const idOf = async (text: string): Promise<string> => {
		const number = taskNumberOf(key, text);
		if (number === undefined) return text;
		const found = (await backend.list()).find(task => task.number === number);
		if (found === undefined) throw new TaskNotFoundError(text.trim());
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

/** `TASK-12` for a task of a local project with a key and a number, else undefined (never built for a forge or a remote storage). */
export function taskKeyOf(
	ctx: { project: { key?: string }; store: { kind: string } },
	task: { number?: number }
): string | undefined {
	const { key } = ctx.project;
	return key === undefined || task.number === undefined || ctx.store.kind !== 'local' ? undefined : `${key}-${task.number}`;
}
