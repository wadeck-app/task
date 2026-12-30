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

/** The project that holds the tasks: the kind of its storage and its key. */
export interface TaskHolder {
	kind: string;
	key?: string;
}

export interface KeyedStore {
	kind: string;
	/**
	 * Set when `kind` is a wrapper that only delivers the writes: the kind of the wrapped storage, whose data is in THIS project's
	 * data folder.
	 */
	storedKind?: string;
	/** Set when another project holds the tasks (`remote`): ITS kind and key name them, never the ones of this project. */
	holder?: TaskHolder;
}

/** The storage kind of the data of this project: what every "are the tasks local files here" decision reads. */
export const storedKindOf = (store: KeyedStore): string => store.storedKind ?? store.kind;

/** What names the tasks of a context: the holder of a `remote` project, else this project. */
export function taskHolderOf(ctx: { project: { key?: string }; store: KeyedStore }): TaskHolder {
	const { key } = ctx.project;
	return ctx.store.holder ?? { kind: storedKindOf(ctx.store), ...(key === undefined ? {} : { key }) };
}

/**
 * The backend with the storage facts of {@link KeyedStore}. Always wrapped, also with no fact: a lazy backend answers any unknown
 * property with a function. `holder` is looked up at each use, never before one.
 */
export function withStorageFacts(
	backend: TaskBackend,
	facts: { storedKind?: string; holder?: () => TaskHolder | undefined }
): TaskBackend {
	return new Proxy(backend, {
		get(target, property) {
			if (property === 'storedKind') return facts.storedKind;
			if (property === 'holder') return facts.holder?.();
			return Reflect.get(target, property) as unknown;
		},
	});
}

/**
 * The backend of a project whose `findByPrefix` and `resolve` also accept `<KEY>-<n>`.
 * - LOCAL: the task whose number is n. A number nobody has is a TaskNotFoundError naming the reference; when no task of the project
 *   has a number at all, a TasksNotNumberedError with the fix (see `TaskStore.numberTasks`).
 * - github / gitlab: the task whose id is the string n (the provider number); the forge answers or says not found, no counter.
 * - migrating: the backend is returned as it is (its own ids).
 * - a wrapper delivering the writes (`storedKind` given): as the storage it wraps.
 * - remote: the backend is returned as it is, the reference goes to the peer, which resolves it with ITS key.
 * Every other method, and every text that is not that form, goes to the backend untouched.
 */
export function withKeyResolution(
	backend: TaskBackend,
	projectKey: string | undefined,
	projectName?: string,
	storedKind?: string
): TaskBackend {
	if (projectKey === undefined) return backend;
	const kind = storedKind ?? backend.kind;
	const forge = FORGE_KINDS.includes(kind);
	if (kind !== 'local' && !forge) return backend;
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
 * provider number). Undefined otherwise (no key, unnumbered local task, migrating).
 */
export function taskKeyOf(
	ctx: { project: { key?: string }; store: KeyedStore },
	task: { id?: string; number?: number }
): string | undefined {
	const { kind, key } = taskHolderOf(ctx);
	if (key === undefined) return undefined;
	if (kind === 'local') return task.number === undefined ? undefined : `${key}-${task.number}`;
	if (FORGE_KINDS.includes(kind) && task.id !== undefined && /^[1-9]\d*$/.test(task.id))
		return `${key}-${task.id}`;
	return undefined;
}
