// Keeps the matching nodes of a forest and their ancestors: the rule of `getForest({ predicate })`, for a storage that applies it to a
// forest it received. Iterative (any depth).
import type { TaskSummary, TaskTreeNode } from '../store/TaskStore.js';

export function pruneForest(roots: TaskTreeNode[], predicate: (task: TaskSummary) => boolean): TaskTreeNode[] {
	const preorder: TaskTreeNode[] = [];
	const pending = [...roots].reverse();
	while (pending.length > 0) {
		const node = pending.pop()!;
		preorder.push(node);
		pending.push(...[...node.children].reverse());
	}
	// Backwards, children are visited before their parents.
	const keep = new Set<string>();
	for (const node of preorder.reverse()) {
		node.children = node.children.filter(child => keep.has(child.id));
		if (node.children.length > 0 || predicate(node)) keep.add(node.id);
	}
	return roots.filter(root => keep.has(root.id));
}
