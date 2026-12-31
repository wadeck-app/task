// The refusals that depend on what is stored. One copy: the local store enforces them on write, and a storage that sends its writes
// elsewhere asks them of this node's state before sending. Nothing here reads or writes.
import { TaskConflictError } from '../errors.js';
import type { LinkType, TaskLink, TaskStatus, TaskSummary } from '../store/TaskStore.js';

const SINGLE_TARGET_LINK_TYPES: ReadonlySet<LinkType> = new Set<LinkType>(['duplicateOf']);

export function assertStatusChange(id: string, current: TaskStatus, next: TaskStatus): void {
	if (current === next) throw new TaskConflictError(`Task "${id}" is already in status "${next}"`);
}

/** The parents of `id`, nearest first; the visited guard turns a corrupted (cyclic) index into an error. */
export function ancestorIdsOf(id: string, tasks: readonly TaskSummary[]): string[] {
	const parentOf = new Map(tasks.map(t => [t.id, t.parentId]));
	const ancestors: string[] = [];
	const visited = new Set<string>([id]);
	let current = parentOf.get(id);
	while (current !== undefined) {
		if (visited.has(current)) {
			throw new Error(`Task index is corrupted: parent cycle detected at "${current}"`);
		}
		visited.add(current);
		ancestors.push(current);
		current = parentOf.get(current);
	}
	return ancestors;
}

export function assertNotOwnParent(id: string, parentId: string): void {
	if (id === parentId) throw new TaskConflictError(`Task "${id}" cannot be its own parent`);
}

export function assertNoParentCycle(id: string, parentId: string, tasks: readonly TaskSummary[]): void {
	const parentAncestors = ancestorIdsOf(parentId, tasks);
	if (!parentAncestors.includes(id)) return;
	// Each arrow reads "has as parent": id -> parentId -> ... -> id.
	const cyclePath = [id, parentId, ...parentAncestors.slice(0, parentAncestors.indexOf(id) + 1)];
	throw new TaskConflictError(
		`Cannot set parent of "${id}" to "${parentId}": it would create a cycle (${cyclePath.join(' -> ')}); "${parentId}" is a descendant of "${id}"`
	);
}

export function assertHasParent(id: string, parentId: string | undefined): void {
	if (parentId === undefined) throw new TaskConflictError(`Task "${id}" has no parent`);
}

export function assertNotSelfLink(id: string, targetId: string): void {
	if (id === targetId) throw new TaskConflictError(`Task "${id}" cannot be linked to itself`);
}

/**
 * Breadth-first search along `type` links from `from` to `to`, over the whole graph.
 * Returns the path [from, ..., to], or undefined when `to` is unreachable.
 */
function findLinkPath(type: LinkType, from: string, to: string, tasks: readonly TaskSummary[]): string[] | undefined {
	const edges = new Map<string, string[]>();
	for (const task of tasks) {
		const targets = (task.links ?? []).filter(l => l.type === type).map(l => l.target);
		if (targets.length > 0) edges.set(task.id, targets);
	}
	const cameFrom = new Map<string, string | undefined>([[from, undefined]]);
	const queue = [from];
	for (let head = 0; head < queue.length; head++) {
		const node = queue[head]!;
		if (node === to) {
			const path: string[] = [];
			for (let step: string | undefined = node; step !== undefined; step = cameFrom.get(step)) {
				path.unshift(step);
			}
			return path;
		}
		for (const next of edges.get(node) ?? []) {
			if (!cameFrom.has(next)) {
				cameFrom.set(next, node);
				queue.push(next);
			}
		}
	}
	return undefined;
}

/** A duplicate, a second target of a single-target type, or a cycle in the graph of that link type (checked transitively). */
export function assertLinkAllowed(
	id: string,
	links: readonly TaskLink[],
	type: LinkType,
	targetId: string,
	tasks: readonly TaskSummary[]
): void {
	if (links.some(l => l.type === type && l.target === targetId)) {
		throw new TaskConflictError(`Task "${id}" is already ${type} "${targetId}"`);
	}
	const sameType = links.find(l => l.type === type);
	if (SINGLE_TARGET_LINK_TYPES.has(type) && sameType) {
		throw new TaskConflictError(
			`Task "${id}" is already a ${type} of "${sameType.target}". Run: task unlink ${id} ${type} ${sameType.target} first`
		);
	}
	const cyclePath = findLinkPath(type, targetId, id, tasks);
	if (cyclePath) {
		throw new TaskConflictError(
			`Cannot link "${id}" ${type} "${targetId}": it would create a cycle (${[id, ...cyclePath].join(' -> ')})`
		);
	}
}

export function assertLinked(id: string, links: readonly TaskLink[], type: LinkType, targetId: string): void {
	if (!links.some(l => l.type === type && l.target === targetId)) {
		throw new TaskConflictError(`Task "${id}" is not ${type} "${targetId}"`);
	}
}
