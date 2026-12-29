// Row shapes of the module pages: tasks and trees decorated with the links the views navigate with.
import { LINK_TYPES } from '@wadeck-app/task-core';
import type { TaskLinks, TaskSummary, TaskTreeNode } from '@wadeck-app/task-core';
import { withTaskKey, withTaskKeyTree } from '@wadeck-app/task-service';
import type { Keyed, TaskServiceContext } from '@wadeck-app/task-service';

import { shortTitle, shortUtcTime } from './display.js';
import { detailHref } from './hrefs.js';
import type { ProjectIdentity } from '../projects/projectRef.js';

type ProjectRef = ProjectIdentity & { path: string };

/** A tree node whose descendants carry `taskKey` too (see `withTaskKeyTree`). */
export type KeyedTreeNode = Keyed<Omit<TaskTreeNode, 'children'>> & { children: KeyedTreeNode[] };

/** The tree with `taskKey` on every node (task-service `withTaskKeyTree`, typed down the whole tree). */
export function keyedTree(ctx: TaskServiceContext, node: TaskTreeNode): KeyedTreeNode {
	return withTaskKeyTree(ctx, node) as unknown as KeyedTreeNode;
}

/** The linked tasks of every relation with `taskKey`: the rows the views show name a task by its key, never its id. */
export function keyedLinks(ctx: TaskServiceContext, links: TaskLinks): Record<string, Array<Keyed<TaskSummary>>> {
	return Object.fromEntries(
		Object.entries(links).map(([relation, tasks]) => [relation, tasks.map(task => withTaskKey(ctx, task))])
	);
}

/**
 * Tasks with the project, the link to their detail page, and the texts a table shows: a truncated title and the
 * creation time (the DSL table cannot truncate nor format a column).
 */
export function withRowLinks<T extends TaskSummary>(project: ProjectRef, tasks: T[]) {
	return tasks.map(task => ({
		...task,
		titleText: shortTitle(task.title),
		created: shortUtcTime(task.createdAt),
		updated: task.updatedAt === undefined ? '' : shortUtcTime(task.updatedAt),
		projectPath: project.path,
		href: detailHref(project, task.id),
	}));
}

/** A tree node with the link to its detail page. */
export type LinkedTreeNode = Omit<KeyedTreeNode, 'children'> & { href: string; children: LinkedTreeNode[] };

/** The nested tree with the detail link on every node. */
export function withTreeLinks(project: ProjectRef, nodes: KeyedTreeNode[]): LinkedTreeNode[] {
	return nodes.map(node => ({
		...node,
		href: detailHref(project, node.id),
		children: withTreeLinks(project, node.children),
	}));
}

// Indentation of the flat tree view: em spaces survive HTML whitespace collapsing, unlike plain spaces.
const EM_SPACE = String.fromCodePoint(0x2003);
const BRANCH = String.fromCodePoint(0x2514);

interface TreeRow {
	id: string;
	taskKey: string;
	title: string;
	status: string;
	depth: number;
	/** The title, indented by depth: what a flat table shows as the hierarchy. */
	label: string;
	href: string;
	selected?: true;
}

/** The indented, truncated title of a node; the task the tree was asked for says so (its row is otherwise not told apart). */
function treeLabel(node: KeyedTreeNode, depth: number): string {
	const title = shortTitle(node.title) + (node.selected ? ' (this task)' : '');
	return depth === 0 ? title : `${EM_SPACE.repeat(depth - 1)}${BRANCH} ${title}`;
}

/**
 * Depth-first rows of a tree. A DataTable shows them with a row click to the detail page; the TreeView component
 * cannot navigate from YAML (its selection is a callback), hence the flat view.
 */
export function flattenTree(project: ProjectRef, nodes: KeyedTreeNode[], depth = 0): TreeRow[] {
	return nodes.flatMap(node => [
		{
			id: node.id,
			taskKey: node.taskKey,
			title: node.title,
			status: node.status,
			depth,
			label: treeLabel(node, depth),
			href: detailHref(project, node.id),
			...(node.selected ? { selected: true as const } : {}),
		},
		...flattenTree(project, node.children, depth + 1),
	]);
}

interface LinkRow {
	relation: string;
	/** "outgoing": stored on this task; "derived": the inverse of a link stored on the other task. */
	direction: 'outgoing' | 'derived';
	id: string;
	taskKey: string;
	title: string;
	titleText: string;
	status: string;
	href: string;
}

/** One row per linked task, flagged stored ("outgoing") or derived (the inverse of a link held by the other task). */
export function linkRows(project: ProjectRef, links: Record<string, Array<Keyed<TaskSummary>>>): LinkRow[] {
	const stored: readonly string[] = LINK_TYPES;
	return Object.entries(links).flatMap(([relation, tasks]) =>
		tasks.map(task => ({
			relation,
			direction: stored.includes(relation) ? ('outgoing' as const) : ('derived' as const),
			id: task.id,
			taskKey: task.taskKey,
			title: task.title,
			titleText: shortTitle(task.title),
			status: task.status,
			href: detailHref(project, task.id),
		}))
	);
}
