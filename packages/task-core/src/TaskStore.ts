import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AmbiguousTaskPrefixError, TaskConflictError, TaskNotFoundError } from './errors.js';
import { firstNumberToGive, numberingOrder, planNumbering } from './numbering.js';
import { checkOperationStamp, derivedCommentId, derivedTaskId } from './operationStamp.js';
import type { OperationStamp } from './operationStamp.js';
import type { NumberingRow } from './numbering.js';
import { ProjectWriteLock } from './projectLock.js';
import type { WriteLockOptions } from './projectLock.js';
import {
	TaskNotClaimedError,
	TaskReleaseRefusedError,
	assertNoLiveLease,
	checkAssigneeExpectation,
	carriedHolderProbe,
	decideClaim,
	readLegacyClaim,
	normalizeAssignee,
	normalizeClaimRequest,
	normalizePriority,
} from './taskFields.js';
import { checkAttachments } from './commentAttachments.js';
import type { CommentAttachment } from './commentAttachments.js';
import { attachmentFile, attachmentFolder, nextAttachmentSequence } from './taskAttachments.js';
import type { TaskAttachment } from './taskAttachments.js';
import { pruneForest } from './pruneForest.js';
import type { ClaimDecision, ClaimHolder, ClaimOutcome, ClaimRequest } from './taskFields.js';
import {
	CommentNotFoundError,
	generateCommentId,
	normalizeCommentAuthor,
	normalizeCommentText,
	type CommentChange,
	type CommentEdit,
	type TaskComment,
} from './taskComments.js';

// Inlined from flow-cli/storage/ExecutionStore to avoid pulling in flow-specific dependencies.
function generateExecutionId(): string {
	const hex = crypto.randomUUID().replace(/-/g, '');
	return parseInt(hex.slice(0, 11), 16).toString(36).padStart(8, '0').slice(-8);
}

// Status is validated against the project's configured `statuses` list (see TaskConfigLoader),
// not a fixed enum: task-cli's status set is project-defined, unlike flow-cli's execution lifecycle.
export type TaskStatus = string;

// Directional links, stored on the source task only. Each type has a derived, read-only inverse name
// (see INVERSE_LINK_NAMES) computed from the other tasks' links: A blockedBy B <=> B blocks A.
export const LINK_TYPES = ['blockedBy', 'duplicateOf', 'causedBy'] as const;
export type LinkType = (typeof LINK_TYPES)[number];
export type InverseLinkName = 'blocks' | 'duplicates' | 'causes';
export const INVERSE_LINK_NAMES: Record<LinkType, InverseLinkName> = {
	blockedBy: 'blocks',
	duplicateOf: 'duplicates',
	causedBy: 'causes',
};
// A task is a duplicate of at most one canonical task.
const SINGLE_TARGET_LINK_TYPES: ReadonlySet<LinkType> = new Set<LinkType>(['duplicateOf']);

export interface TaskLink {
	type: LinkType;
	target: string;
}

export interface TaskSummary {
	id: string;
	title: string;
	status: TaskStatus;
	createdAt: string;
	// Absent when the task has no outgoing link. Mirrored from TaskRecord so graph queries never read task files.
	links?: TaskLink[];
	// Absent for root tasks. Mirrored from TaskRecord so hierarchy queries never need to read task files.
	parentId?: string;
	// Absent = the project's default priority / nobody holds the task / no lease. Mirrored from TaskRecord so a dispatcher's
	// list never reads task files. Old indexes without them stay valid.
	priority?: string;
	assignee?: string;
	claimUntil?: string;
	/**
	 * ISO instant the task entered its CURRENT status (creation, then every status change); not `updatedAt`, which any edit moves.
	 * Absent in an index written before the field existed (see `TaskStore.backfillStatusSince`) and on a backend that cannot tell.
	 */
	statusSince?: string;
	/**
	 * ISO instant of the LAST CHANGE of the task (any edit, status change, comment, label, link...), mirrored from the task file.
	 * Absent in an index written before the field existed (see `TaskStore.backfillUpdatedAt`) and on a backend that cannot tell.
	 */
	updatedAt?: string;
	/**
	 * The task type, mirrored from the task file (the board's `type` sort reads the index only). Absent = the task has none, or the backend
	 * cannot tell. An index written before the field existed gets it once (see `TaskStore.backfillType`).
	 */
	type?: string;
	/** Project number of the task (the n of KEY-n), mirrored from the task file; absent until the project is numbered (see {@link TaskStore.numberTasks}). */
	number?: number;
}

export interface TaskTreeNode extends TaskSummary {
	children: TaskTreeNode[];
	// Only set by getFullTree(), on the requested task.
	selected?: true;
}

export type TaskLinks = Record<LinkType | InverseLinkName, TaskSummary[]>;

/** What an activity entry is about. Status changes are not here: they stay in `TaskRecord.history`. */
export type ActivityKind =
	| 'type'
	| 'label-added'
	| 'label-removed'
	| 'meta-set'
	| 'meta-removed'
	| 'parent'
	| 'link-added'
	| 'link-removed'
	// Mirror of a parent change, written on the PARENT (always `inverse`, `target` = the child).
	| 'child-added'
	| 'child-removed'
	| 'title'
	| 'description'
	// `oldValue` / `newValue`: the priority or the assignee (either absent). `assignee` is a hand-made change; a claim has its own kinds.
	| 'priority'
	| 'assignee'
	// A claim (also a renewal or a takeover): `newValue` = the worker, `field` = the lease end (ISO), `oldValue` = the previous holder of a takeover.
	| 'claim'
	// The holder gave the task up: `oldValue` = the holder.
	| 'release'
	// An event of a remote system (a forge) that has no task equivalent (assigned, locked...): `field` is its name, `newValue` its detail. Never written by the local store.
	| 'other'
	// Comments: an added one is not logged here (the comment itself is the record); `field` is the comment id.
	| 'comment-edited'
	| 'comment-removed';

/**
 * One change of a task, appended to `TaskRecord.activity` in the same write as the change. Only the keys that apply are
 * stored. `oldValue` / `newValue`: the type, the label (new for added, old for removed), the metadata value, the parent
 * id, or a preview of a title / description (see {@link ACTIVITY_PREVIEW_MAX}). `field`: the metadata key, or the stored
 * link type. `target`: the other task of a link. `inverse`: the entry is the mirror of a link (or, for `child-added` / `child-removed`, of a parent change) held by `target`.
 */
export interface ActivityEntry {
	at: string;
	kind: ActivityKind;
	field?: string;
	oldValue?: string;
	newValue?: string;
	target?: string;
	inverse?: true;
}

/** A stored title / description preview is at most this long (an ellipsis of three dots included): never the full text. */
export const ACTIVITY_PREVIEW_MAX = 200;

/** The text as stored in an activity entry: unchanged up to the maximum, else cut with a trailing `...`. */
export function activityPreview(text: string): string {
	return text.length <= ACTIVITY_PREVIEW_MAX ? text : `${text.slice(0, ACTIVITY_PREVIEW_MAX - 3)}...`;
}

type ActivityParts = Partial<Omit<ActivityEntry, 'at' | 'kind'>>;

// Only the keys that have a value (an undefined key would be dropped by JSON anyway, but not by toEqual-style readers).
function activityEntry(at: string, kind: ActivityKind, parts: ActivityParts = {}): ActivityEntry {
	const defined = Object.entries(parts).filter(([, value]) => value !== undefined);
	return { at, kind, ...Object.fromEntries(defined) };
}

export interface TaskRecord {
	id: string;
	/** Project number (the n of KEY-n): given once, never changed, never reused after a delete. Absent until the project is numbered. */
	number?: number;
	title: string;
	// Stored only when it differs from `title` (a task without body has none); read it as `description ?? title`.
	// Files written before this rule hold the title twice and stay valid.
	description?: string;
	status: TaskStatus;
	// Outgoing links only; absent when empty. Acyclic per link type (enforced by addLink()).
	links?: TaskLink[];
	// Absent for root tasks. Hierarchy depth is unlimited; cycles are rejected by setParent().
	parentId?: string;
	type?: string;
	labels?: string[];
	meta?: Record<string, string>;
	/** One of the project's priorities (free text, 1..50 characters); absent = the project's default priority. */
	priority?: string;
	/** Who is responsible for the task and works on it: free text, 1..100 characters, no user model; absent = nobody. */
	assignee?: string;
	/** ISO instant the lease of `assignee` ends; absent = assigned without expiry. */
	claimUntil?: string;
	/** Who is behind a leased hold (host, process...), when the caller said. */
	holder?: ClaimHolder;
	/** Old data only: the responsible person of a record that had a separate claim (see readLegacyClaim). Never in an answer. */
	formerAssignee?: string;
	createdAt: string;
	updatedAt: string;
	history: Array<{ status: TaskStatus; timestamp: string }>;
	/** Changes other than status, oldest first; absent in files written before the log existed (no migration). */
	activity?: ActivityEntry[];
	/** Free-text notes, oldest first; absent when there are none (and in files written before comments existed). */
	comments?: TaskComment[];
	/** Files kept in the data dir of the project (see taskAttachments.ts); absent when there are none. */
	attachments?: TaskAttachment[];
}

interface TaskIndex {
	tasks: TaskSummary[];
	/** Set once every entry mirrors the `type` of its task file: an index without it is of an older version (see `backfillType`). */
	typesMirrored?: true;
	/**
	 * The number the next created task gets. Absent = the project is not numbered yet: a task is created without number and
	 * {@link TaskStore.numberTasks} starts the numbering. Only ever grows, so a deleted number is never given again.
	 */
	nextNumber?: number;
}

export interface TaskStoreOptions {
	/** Writes `content` to `file` (the directory exists). A failure must throw. */
	writeFile?: (file: string, content: string) => void;
	/** Called after every change made on disk (a file written, renamed or removed); the replay tests cut there. */
	onDiskWrite?: () => void;
	/** The priorities the project allows, highest first. When given, any other priority is refused (UnknownPriorityError); absent = any text up to 50 characters. */
	priorities?: readonly string[];
	/** The project write lock (wait limit, warnings, clock): see projectLock.ts. The defaults wait up to 10 s and warn through `process.emitWarning`. */
	lock?: WriteLockOptions;
}

/** What {@link TaskStore.claim} answers: the task as saved, how the claim went and who held the task before a takeover. */
export interface ClaimChange extends ClaimDecision {
	task: TaskRecord;
}

/** What {@link TaskStore.release} answers: the task as saved and who held it. */
export interface ReleaseChange {
	task: TaskRecord;
	previousAssignee: string;
}

export type { ClaimOutcome, ClaimRequest };

// The lease of a record and what only goes with one.
function dropLease(record: TaskRecord): void {
	delete record.claimUntil;
	delete record.holder;
	delete record.formerAssignee;
}

export class TaskStore {
	/**
	 * @param tasksDir where the task files live; the index is `<tasksDir>/../task-index.json` (so a data dir holds `tasks/` and `task-index.json`).
	 * @param options.writeFile how a file is written (default: plain `fs.writeFileSync`); task-service injects an atomic write.
	 */
	constructor(
		private readonly tasksDir: string,
		options: TaskStoreOptions = {}
	) {
		const write = options.writeFile ?? ((file, content) => fs.writeFileSync(file, content, 'utf8'));
		this.wrote = options.onDiskWrite ?? (() => {});
		this.writeFile = (file, content) => {
			write(file, content);
			this.wrote();
		};
		this.priorities = options.priorities;
		this.writeLock = new ProjectWriteLock(path.join(path.dirname(tasksDir), '.write-lock'), options.lock);
	}

	private readonly writeFile: (file: string, content: string) => void;
	private readonly wrote: () => void;
	private readonly priorities: readonly string[] | undefined;
	private readonly writeLock: ProjectWriteLock;
	/** The stamp of the operation running now (see {@link TaskStore.withStamp}); the store is synchronous, so there is one at most. */
	private stamp: OperationStamp | undefined;

	/**
	 * Runs `operation` with an imposed id, time and author, under the write lock: every id and timestamp it stores derives from the
	 * stamp, and each write recognises its own effect, so replaying it after a cut completes it. Without a stamp: just runs it.
	 */
	withStamp<T>(stamp: OperationStamp | undefined, operation: () => T): T {
		if (stamp === undefined) return operation();
		checkOperationStamp(stamp);
		return this.withWriteLock(() => {
			const previous = this.stamp;
			this.stamp = stamp;
			try {
				return operation();
			} finally {
				this.stamp = previous;
			}
		});
	}

	/** What a create carries beyond the task itself, checked before its first write. */
	checkCreate(input: { priority?: string; attachments?: readonly CommentAttachment[] }): void {
		if (input.priority !== undefined) normalizePriority(input.priority, this.priorities);
		const attachments = input.attachments ?? [];
		checkAttachments(attachments);
		this.checkAttachmentNames(attachments);
	}

	exists(id: string): boolean {
		return fs.existsSync(this.taskFilePath(id));
	}

	private now(): string {
		return this.stamp?.at ?? new Date().toISOString();
	}

	/** True when the running stamped operation is the one that last wrote this record. */
	private writtenByThis(record: TaskRecord): boolean {
		return this.stamp !== undefined && record.updatedAt === this.stamp.at;
	}

	/** The activity entry the running stamped operation already wrote on this record, when it did. */
	private logged(record: TaskRecord, kind: ActivityKind, field?: string): ActivityEntry | undefined {
		const at = this.stamp?.at;
		return record.activity?.find(
			e => e.at === at && e.kind === kind && !e.inverse && (field === undefined || e.field === field)
		);
	}

	/**
	 * Runs `operation` holding the project write lock (`<data dir>/.write-lock`), so the read, the checks and the writes of a
	 * mutation (task file and index) never interleave with another process. Reentrant: the outermost call takes it, a nested one
	 * (a mutator that calls another) joins it. The backend wraps its revision check in it too.
	 */
	withWriteLock<T>(operation: () => T): T {
		return this.writeLock.run(operation);
	}

	/**
	 * @param description stored only when it differs from `title`.
	 * @param createdAt ISO instant to record instead of now (a task migrated from another system); not validated here.
	 */
	create(
		title: string,
		initialStatus: TaskStatus,
		parentId?: string,
		description?: string,
		createdAt?: string
	): TaskRecord {
		return this.withWriteLock(() => {
			if (parentId !== undefined) {
				this.requireParent(parentId);
			}
			this.ensureDirectory();

			const now = createdAt ?? this.now();
			const id = this.stamp === undefined ? generateExecutionId() : derivedTaskId(this.stamp.id);
			if (this.stamp !== undefined && this.exists(id)) {
				return this.completeCreate(id, now);
			}
			// A numbered project gives the next number in the same index write as the entry (under the write lock).
			const index = this.readIndex();
			const number = index.nextNumber;

			const record: TaskRecord = {
				id,
				...(number !== undefined && { number }),
				title,
				...(description !== undefined && description !== title && { description }),
				status: initialStatus,
				...(parentId !== undefined && { parentId }),
				createdAt: now,
				updatedAt: now,
				history: [{ status: initialStatus, timestamp: now }],
			};

			this.writeFile(this.taskFilePath(id), JSON.stringify(record, null, 2));
			this.indexNewTask(index, record);

			return record;
		});
	}

	// The replay of a create cut after the task file: the index entry is added when it is missing; later writes are the caller's.
	private completeCreate(id: string, createdAt: string): TaskRecord {
		const record = this.get(id);
		if (record.createdAt !== createdAt) {
			throw new TaskConflictError(
				`Task "${id}" already exists and was not created by operation "${this.stamp?.id}": an operation id is used once`
			);
		}
		const index = this.readIndex();
		if (!index.tasks.some(t => t.id === id)) {
			this.indexNewTask(index, record);
		}
		return record;
	}

	private indexNewTask(index: TaskIndex, record: TaskRecord): void {
		const { id, number, title, status, createdAt, parentId } = record;
		index.tasks.push({
			id,
			...(number !== undefined && { number }),
			title,
			status,
			createdAt,
			statusSince: createdAt,
			updatedAt: createdAt,
			...(parentId !== undefined && { parentId }),
		});
		if (number !== undefined) {
			index.nextNumber = Math.max(index.nextNumber ?? 0, number + 1);
		}
		this.writeIndex(index);
	}

	/**
	 * Attaches a task under a parent. Throws if either task is missing, if the task would be its own
	 * parent, or if the parent is already a descendant of the task (which would create a cycle).
	 */
	setParent(id: string, parentId: string): TaskRecord {
		return this.withWriteLock(() => {
			const record = this.get(id);
			const done = this.logged(record, 'parent');
			if (done !== undefined && done.newValue === parentId) {
				return this.completeParent(record, done.oldValue);
			}
			if (id === parentId) {
				throw new TaskConflictError(`Task "${id}" cannot be its own parent`);
			}
			this.requireParent(parentId);
			const parentAncestors = this.ancestorIds(parentId);
			if (parentAncestors.includes(id)) {
				// Each arrow reads "has as parent": id -> parentId -> ... -> id.
				const cyclePath = [id, parentId, ...parentAncestors.slice(0, parentAncestors.indexOf(id) + 1)];
				throw new TaskConflictError(
					`Cannot set parent of "${id}" to "${parentId}": it would create a cycle (${cyclePath.join(' -> ')}); "${parentId}" is a descendant of "${id}"`
				);
			}
			return this.writeParent(record, parentId);
		});
	}

	removeParent(id: string, options: { mirror?: boolean } = {}): TaskRecord {
		return this.withWriteLock(() => {
			const record = this.get(id);
			if (record.parentId === undefined) {
				const done = this.logged(record, 'parent');
				if (done !== undefined && done.newValue === undefined) {
					return this.completeParent(record, done.oldValue);
				}
				throw new TaskConflictError(`Task "${id}" has no parent`);
			}
			return this.writeParent(record, undefined, options.mirror !== false);
		});
	}

	/**
	 * Adds an outgoing link `id <type> targetId`. Throws on an unknown type, a missing task, a
	 * self-link, a duplicate, a second duplicateOf target, or if it would close a cycle in the
	 * graph of that link type (checked transitively over the whole graph).
	 */
	addLink(id: string, type: LinkType, targetId: string): TaskRecord {
		return this.withWriteLock(() => {
			if (!(LINK_TYPES as readonly string[]).includes(type)) {
				throw new Error(`Unknown link type "${type}". Valid types: ${LINK_TYPES.join(', ')}`);
			}
			const record = this.get(id);
			if (id === targetId) {
				throw new TaskConflictError(`Task "${id}" cannot be linked to itself`);
			}
			if (!fs.existsSync(this.taskFilePath(targetId))) {
				throw new Error(`Target task not found: ${targetId}`);
			}
			const links = record.links ?? [];
			const added = this.logged(record, 'link-added', type);
			if (added?.target === targetId && links.some(l => l.type === type && l.target === targetId)) {
				this.syncEntry(record);
				this.logInverseLink(id, 'link-added', type, targetId);
				return record;
			}
			if (links.some(l => l.type === type && l.target === targetId)) {
				throw new TaskConflictError(`Task "${id}" is already ${type} "${targetId}"`);
			}
			const sameType = links.find(l => l.type === type);
			if (SINGLE_TARGET_LINK_TYPES.has(type) && sameType) {
				throw new TaskConflictError(
					`Task "${id}" is already a ${type} of "${sameType.target}". Run: task unlink ${id} ${type} ${sameType.target} first`
				);
			}
			const cyclePath = this.findLinkPath(type, targetId, id);
			if (cyclePath) {
				throw new TaskConflictError(
					`Cannot link "${id}" ${type} "${targetId}": it would create a cycle (${[id, ...cyclePath].join(' -> ')})`
				);
			}
			const result = this.writeLinks(
				record,
				[...links, { type, target: targetId }],
				'link-added',
				type,
				targetId
			);
			this.logInverseLink(id, 'link-added', type, targetId);
			return result;
		});
	}

	removeLink(id: string, type: LinkType, targetId: string): TaskRecord {
		return this.withWriteLock(() => {
			const record = this.get(id);
			const links = record.links ?? [];
			if (!links.some(l => l.type === type && l.target === targetId)) {
				if (this.logged(record, 'link-removed', type)?.target === targetId) {
					this.syncEntry(record);
					this.logInverseLink(id, 'link-removed', type, targetId);
					return record;
				}
				throw new TaskConflictError(`Task "${id}" is not ${type} "${targetId}"`);
			}
			const result = this.writeLinks(
				record,
				links.filter(l => !(l.type === type && l.target === targetId)),
				'link-removed',
				type,
				targetId
			);
			this.logInverseLink(id, 'link-removed', type, targetId);
			return result;
		});
	}

	/** Outgoing links (by type) and their derived inverses (blocks, duplicates, causes) as summaries. */
	getLinks(id: string): TaskLinks {
		const { links, dangling } = this.getLinksLenient(id);
		const first = dangling[0];
		if (first) {
			throw new Error(`Task index is corrupted: link target "${first.target}" of "${id}" not found`);
		}
		return links;
	}

	/**
	 * Like {@link getLinks}, but a link whose target is not in the index (data edited outside task) is reported in
	 * `dangling` instead of failing: the other links are still returned, so the task stays readable and repairable.
	 */
	getLinksLenient(id: string): { links: TaskLinks; dangling: TaskLink[] } {
		const tasks = this.readIndex().tasks;
		const byId = new Map(tasks.map(t => [t.id, t]));
		if (!byId.has(id)) {
			throw new TaskNotFoundError(id);
		}
		const result: TaskLinks = {
			blockedBy: [],
			blocks: [],
			duplicateOf: [],
			duplicates: [],
			causedBy: [],
			causes: [],
		};
		const dangling: TaskLink[] = [];
		for (const task of tasks) {
			for (const link of task.links ?? []) {
				if (task.id === id) {
					const target = byId.get(link.target);
					if (target) {
						result[link.type].push(target);
					} else {
						dangling.push(link);
					}
				}
				if (link.target === id) {
					result[INVERSE_LINK_NAMES[link.type]].push(task);
				}
			}
		}
		return { links: result, dangling };
	}

	/** Direct blockers of a task that are not in a terminal status. */
	getOpenBlockers(id: string, isTerminal: (status: TaskStatus) => boolean): TaskSummary[] {
		// A dangling blockedBy link blocks nothing (there is no task): it is skipped, not a failure.
		return this.getLinksLenient(id).links.blockedBy.filter(t => !isTerminal(t.status));
	}

	/**
	 * Tasks that `blockerId` was the last open blocker of: still open themselves, blocked by it, and
	 * with every blocker (including it) now terminal. Empty while `blockerId` itself is not terminal.
	 */
	getUnblockedBy(blockerId: string, isTerminal: (status: TaskStatus) => boolean): TaskSummary[] {
		const tasks = this.readIndex().tasks;
		const byId = new Map(tasks.map(t => [t.id, t]));
		const blocker = byId.get(blockerId);
		if (!blocker) {
			throw new TaskNotFoundError(blockerId);
		}
		if (!isTerminal(blocker.status)) {
			return [];
		}
		return tasks.filter(t => {
			const blockerIds = (t.links ?? []).filter(l => l.type === 'blockedBy').map(l => l.target);
			return (
				blockerIds.includes(blockerId) &&
				!isTerminal(t.status) &&
				blockerIds.every(b => {
					const other = byId.get(b);
					return other !== undefined && isTerminal(other.status);
				})
			);
		});
	}

	/** Direct children only. */
	getChildren(id: string): TaskSummary[] {
		return this.readIndex().tasks.filter(t => t.parentId === id);
	}

	/** The full subtree below a task (unlimited depth), built iteratively from the index. */
	getTree(id: string): TaskTreeNode {
		const tasks = this.readIndex().tasks;
		const root = tasks.find(t => t.id === id);
		if (!root) {
			throw new TaskNotFoundError(id);
		}
		const childrenByParent = new Map<string, TaskSummary[]>();
		for (const t of tasks) {
			if (t.parentId !== undefined) {
				const siblings = childrenByParent.get(t.parentId) ?? [];
				siblings.push(t);
				childrenByParent.set(t.parentId, siblings);
			}
		}
		const rootNode: TaskTreeNode = { ...root, children: [] };
		const pending: TaskTreeNode[] = [rootNode];
		const visited = new Set<string>([id]);
		while (pending.length > 0) {
			const node = pending.pop()!;
			for (const child of childrenByParent.get(node.id) ?? []) {
				if (visited.has(child.id)) {
					throw new Error(`Task index is corrupted: cycle detected at "${child.id}"`);
				}
				visited.add(child.id);
				const childNode: TaskTreeNode = { ...child, children: [] };
				node.children.push(childNode);
				pending.push(childNode);
			}
		}
		return rootNode;
	}

	/**
	 * All root tasks (or, with `parentId`, the children of that task) with their full subtrees.
	 * With `predicate`, a node is kept if it matches or if any of its descendants does, so a
	 * matching task is never detached from the ancestors that give it context.
	 */
	getForest(options: { parentId?: string; predicate?: (task: TaskSummary) => boolean } = {}): TaskTreeNode[] {
		const { parentId, predicate } = options;
		const tasks = this.readIndex().tasks;
		if (parentId !== undefined && !tasks.some(t => t.id === parentId)) {
			throw new TaskNotFoundError(parentId);
		}
		const childrenByParent = new Map<string | undefined, TaskSummary[]>();
		for (const t of tasks) {
			const siblings = childrenByParent.get(t.parentId) ?? [];
			siblings.push(t);
			childrenByParent.set(t.parentId, siblings);
		}
		const roots: TaskTreeNode[] = (childrenByParent.get(parentId) ?? []).map(t => ({ ...t, children: [] }));
		const visited = new Set<string>();
		const pending = [...roots].reverse();
		while (pending.length > 0) {
			const node = pending.pop()!;
			if (visited.has(node.id)) {
				throw new Error(`Task index is corrupted: cycle detected at "${node.id}"`);
			}
			visited.add(node.id);
			node.children = (childrenByParent.get(node.id) ?? []).map(t => ({ ...t, children: [] }));
			pending.push(...[...node.children].reverse());
		}
		return predicate ? pruneForest(roots, predicate) : roots;
	}

	/** Every descendant (unlimited depth), flat, each parent listed before its own children. */
	getDescendants(id: string): TaskSummary[] {
		const descendants: TaskSummary[] = [];
		const pending: TaskTreeNode[] = [...this.getTree(id).children].reverse();
		while (pending.length > 0) {
			const { children, ...summary } = pending.pop()!;
			descendants.push(summary);
			pending.push(...[...children].reverse());
		}
		return descendants;
	}

	/**
	 * The complete tree containing a task: rooted at its topmost ancestor, with the requested
	 * task flagged `selected` so it can be located in the output.
	 */
	getFullTree(id: string): TaskTreeNode {
		const ancestors = this.ancestorIds(id);
		const tree = this.getTree(ancestors[ancestors.length - 1] ?? id);
		const pending: TaskTreeNode[] = [tree];
		while (pending.length > 0) {
			const node = pending.pop()!;
			if (node.id === id) {
				node.selected = true;
				break;
			}
			pending.push(...node.children);
		}
		return tree;
	}

	/** Ancestors ordered from the direct parent up to the root. */
	getAncestors(id: string): TaskSummary[] {
		const byId = new Map(this.readIndex().tasks.map(t => [t.id, t]));
		return this.ancestorIds(id).map(ancestorId => byId.get(ancestorId)!);
	}

	get(id: string): TaskRecord {
		const filePath = this.taskFilePath(id);
		if (!fs.existsSync(filePath)) {
			throw new TaskNotFoundError(id);
		}
		try {
			return readLegacyClaim(JSON.parse(fs.readFileSync(filePath, 'utf8')) as TaskRecord);
		} catch (err) {
			throw new Error(`Corrupted task record for ${id}: ${String(err)}`);
		}
	}

	/** The task with this project number; TaskNotFoundError (naming the number) when none has it. */
	findByNumber(number: number): TaskRecord {
		const match = this.readIndex().tasks.find(t => t.number === number);
		if (match === undefined) {
			throw new TaskNotFoundError(String(number));
		}
		return this.get(match.id);
	}

	/** What {@link TaskStore.numberTasks} would do now: the number each unnumbered task gets, in order. Writes nothing. */
	planNumbering(): { rows: NumberingRow[]; total: number } {
		const index = this.readIndex();
		return { rows: planNumbering(index.tasks, index.nextNumber), total: index.tasks.length };
	}

	/**
	 * Numbers the project: every task without a number gets one in creation order (`createdAt`, then id), after the highest number
	 * already given; `nextNumber` is set past the last. Idempotent: a numbered project only fills the tasks created without number
	 * (none, once numbering runs). Task files are written before the index, so an interrupted run leaves numbered files and an index
	 * the next run completes (an entry without number whose file has one is repaired from the file). Returns how many tasks it numbered.
	 */
	numberTasks(): number {
		return this.withWriteLock(() => {
			const index = this.readIndex();
			let next = firstNumberToGive(index.tasks, index.nextNumber);
			const pending = numberingOrder(index.tasks);
			let numbered = 0;
			for (const entry of pending) {
				const file = this.taskFilePath(entry.id);
				const record = readLegacyClaim(JSON.parse(fs.readFileSync(file, 'utf8')) as TaskRecord);
				if (record.number !== undefined) {
					entry.number = record.number;
					next = Math.max(next, record.number + 1);
					continue;
				}
				record.number = next;
				this.writeFile(file, JSON.stringify(record, null, 2));
				entry.number = next;
				next += 1;
				numbered += 1;
			}
			index.nextNumber = next;
			this.writeIndex(index);
			return numbered;
		});
	}

	/**
	 * Numbers the project only when it needs it: no counter yet, or a task without number. A numbered project costs one index read
	 * (no lock, no write). Used for a project that has a key, so the key never meets an unnumbered task. Returns how many tasks it numbered.
	 */
	ensureNumbered(): number {
		const index = this.readIndex();
		if (index.nextNumber !== undefined && index.tasks.every(t => t.number !== undefined)) return 0;
		return this.numberTasks();
	}

	findByPrefix(prefix: string): TaskRecord {
		const lower = prefix.toLowerCase();
		const matches = this.readIndex().tasks.filter(t => t.id.toLowerCase().startsWith(lower));
		if (matches.length === 0) {
			throw new TaskNotFoundError(prefix);
		}
		if (matches.length > 1) {
			throw new AmbiguousTaskPrefixError(
				prefix,
				matches.map(t => t.id)
			);
		}
		return this.get(matches[0]!.id);
	}

	updateStatus(id: string, status: TaskStatus, existing?: TaskRecord): TaskRecord {
		return this.withWriteLock(() => {
			const record = existing ?? this.get(id);
			if (record.status === status) {
				if (this.stamp !== undefined && record.history.at(-1)?.timestamp === this.stamp.at) {
					return this.syncEntry(record);
				}
				throw new TaskConflictError(`Task "${id}" is already in status "${status}"`);
			}
			const now = this.now();

			record.status = status;
			record.updatedAt = now;
			record.history.push({ status, timestamp: now });

			this.persist(record, entry => {
				entry.status = status;
				entry.statusSince = now;
			});

			return record;
		});
	}

	list(): TaskSummary[] {
		const index = this.readIndex();
		return index.tasks;
	}

	setType(id: string, type: string): TaskRecord {
		return this.withWriteLock(() => {
			const record = this.get(id);
			const oldType = record.type;
			record.type = type;
			record.updatedAt = this.now();
			if (oldType !== type) {
				this.appendActivity(
					record,
					activityEntry(record.updatedAt, 'type', { oldValue: oldType, newValue: type })
				);
			}
			this.persist(record, entry => {
				entry.type = type;
			});
			return record;
		});
	}

	addLabel(id: string, label: string): TaskRecord {
		return this.withWriteLock(() => {
			const record = this.get(id);
			record.labels = record.labels ?? [];
			record.updatedAt = this.now();
			if (!record.labels.includes(label)) {
				record.labels.push(label);
				this.appendActivity(record, activityEntry(record.updatedAt, 'label-added', { newValue: label }));
			}
			this.persist(record);
			return record;
		});
	}

	removeLabel(id: string, label: string): TaskRecord {
		return this.withWriteLock(() => {
			const record = this.get(id);
			const had = (record.labels ?? []).includes(label);
			record.labels = (record.labels ?? []).filter(l => l !== label);
			record.updatedAt = this.now();
			if (had) {
				this.appendActivity(record, activityEntry(record.updatedAt, 'label-removed', { oldValue: label }));
			}
			this.persist(record);
			return record;
		});
	}

	/** Replaces the title (file and index). A stored description that now equals it is dropped (it would be the title twice). */
	setTitle(id: string, title: string): TaskRecord {
		return this.withWriteLock(() => {
			const record = this.get(id);
			const oldTitle = record.title;
			record.title = title;
			if (record.description === title) {
				delete record.description;
			}
			record.updatedAt = this.now();
			if (oldTitle !== title) {
				this.appendActivity(
					record,
					activityEntry(record.updatedAt, 'title', {
						oldValue: activityPreview(oldTitle),
						newValue: activityPreview(title),
					})
				);
			}
			this.persist(record, entry => {
				entry.title = title;
			});
			return record;
		});
	}

	/** Replaces the description. An empty one, or one equal to the title, removes the key (the body is the title again). */
	setDescription(id: string, description: string): TaskRecord {
		return this.withWriteLock(() => {
			const record = this.get(id);
			const oldBody = record.description ?? record.title;
			if (description === '' || description === record.title) {
				delete record.description;
			} else {
				record.description = description;
			}
			record.updatedAt = this.now();
			const newBody = record.description ?? record.title;
			if (oldBody !== newBody) {
				this.appendActivity(
					record,
					activityEntry(record.updatedAt, 'description', {
						oldValue: activityPreview(oldBody),
						newValue: activityPreview(newBody),
					})
				);
			}
			this.persist(record);
			return record;
		});
	}

	/** Clears the type (the task has none afterwards). */
	clearType(id: string): TaskRecord {
		return this.withWriteLock(() => {
			const record = this.get(id);
			const oldType = record.type;
			delete record.type;
			record.updatedAt = this.now();
			if (oldType !== undefined) {
				this.appendActivity(record, activityEntry(record.updatedAt, 'type', { oldValue: oldType }));
			}
			this.persist(record, entry => {
				delete entry.type;
			});
			return record;
		});
	}

	/** Removes a metadata key (an absent key changes nothing but `updatedAt`, like removeLabel); the object goes with its last key. */
	removeMeta(id: string, key: string): TaskRecord {
		return this.withWriteLock(() => {
			const record = this.get(id);
			record.updatedAt = this.now();
			if (record.meta !== undefined && Object.hasOwn(record.meta, key)) {
				this.appendActivity(
					record,
					activityEntry(record.updatedAt, 'meta-removed', { field: key, oldValue: record.meta[key] })
				);
				delete record.meta[key];
				if (Object.keys(record.meta).length === 0) {
					delete record.meta;
				}
			}
			this.persist(record);
			return record;
		});
	}

	setMeta(id: string, key: string, value: string): TaskRecord {
		return this.withWriteLock(() => {
			const record = this.get(id);
			// Own property only: a key such as "constructor" must not read as already set.
			const oldValue = Object.hasOwn(record.meta ?? {}, key) ? record.meta![key] : undefined;
			record.meta = record.meta ?? {};
			record.meta[key] = value;
			record.updatedAt = this.now();
			if (oldValue !== value) {
				this.appendActivity(
					record,
					activityEntry(record.updatedAt, 'meta-set', { field: key, oldValue, newValue: value })
				);
			}
			this.persist(record);
			return record;
		});
	}

	/** Appends a comment (text trimmed; blank or over the maximum refused, see taskComments.ts). Not logged in `activity`. */
	addComment(
		id: string,
		text: string,
		author?: string,
		attachments: readonly CommentAttachment[] = []
	): CommentChange {
		return this.withWriteLock(() => {
			checkAttachments(attachments);
			const normalizedText = normalizeCommentText(text);
			const normalizedAuthor = normalizeCommentAuthor(author);
			const record = this.get(id);
			const comments = record.comments ?? [];
			const now = this.now();
			const imposed = this.stamp === undefined ? undefined : derivedCommentId(this.stamp.id);
			const existing = comments.find(c => c.id === imposed);
			if (existing !== undefined) {
				if (existing.at !== now) {
					throw new TaskConflictError(
						`Comment "${existing.id}" already exists on task "${id}": an operation id is used once`
					);
				}
				return { task: this.syncEntry(record), comment: existing };
			}
			const comment: TaskComment = {
				id: imposed ?? generateCommentId(comments.map(c => c.id)),
				at: now,
				text: normalizedText,
				...(normalizedAuthor !== undefined && { author: normalizedAuthor }),
			};
			record.comments = [...comments, comment];
			record.updatedAt = now;
			// The files go first: a failed copy leaves the task untouched (an orphan file is the worst case).
			this.storeAttachments(record, attachments, now, comment.id);
			this.persist(record);
			return { task: record, comment };
		});
	}

	/** Copies files into `<data dir>/attachments/<id>/` and records them on the task (no comment). Refuses before writing when a file breaks the rules. */
	addAttachments(id: string, attachments: readonly CommentAttachment[], skipHeld = false): TaskRecord {
		return this.withWriteLock(() => {
			checkAttachments(attachments);
			const record = this.get(id);
			const now = this.now();
			if (
				this.stamp !== undefined &&
				record.attachments?.some(a => a.addedAt === now && a.commentId === undefined)
			) {
				return this.syncEntry(record);
			}
			const files = skipHeld ? this.notHeld(record, attachments) : attachments;
			if (files.length === 0) {
				return record;
			}
			this.storeAttachments(record, files, now);
			record.updatedAt = now;
			return this.persist(record);
		});
	}

	// The files whose content no task-level attachment holds; one stored entry stands for one file.
	private notHeld(record: TaskRecord, files: readonly CommentAttachment[]): CommentAttachment[] {
		const digest = (bytes: Uint8Array): string => crypto.createHash('sha256').update(bytes).digest('hex');
		const unreadable: string[] = [];
		const held: string[] = [];
		for (const entry of record.attachments ?? []) {
			if (entry.commentId !== undefined) continue;
			try {
				held.push(digest(fs.readFileSync(this.attachmentPath(entry))));
			} catch {
				unreadable.push(entry.name);
			}
		}
		const missing = files.filter(file => {
			const at = held.indexOf(digest(file.bytes));
			if (at >= 0) held.splice(at, 1);
			return at < 0;
		});
		const doubtful = missing.filter(file => unreadable.includes(file.name)).map(file => file.name);
		if (doubtful.length > 0) {
			throw new Error(
				`task "${record.id}" lists ${doubtful.join(', ')} but the stored file cannot be read on this machine: not attached a second time`
			);
		}
		return missing;
	}

	/** Absolute path of a stored file on this machine. */
	attachmentPath(attachment: Pick<TaskAttachment, 'file'>): string {
		return path.join(path.dirname(this.tasksDir), ...attachment.file.split('/'));
	}

	// Writes each file (temp + rename) and appends its entry to `record.attachments`; the caller persists the record.
	private storeAttachments(
		record: TaskRecord,
		files: readonly CommentAttachment[],
		addedAt: string,
		commentId?: string
	): void {
		if (files.length === 0) {
			return;
		}
		this.checkAttachmentNames(files);
		const entries = [...(record.attachments ?? [])];
		let sequence = nextAttachmentSequence(entries);
		fs.mkdirSync(path.join(path.dirname(this.tasksDir), ...attachmentFolder(record.id).split('/')), {
			recursive: true,
		});
		for (const file of files) {
			const relative = attachmentFile(record.id, sequence++, file.name);
			const target = this.attachmentPath({ file: relative });
			// Under a stamp the temp name is the operation's: a replay overwrites what a cut left.
			const temp = `${target}.${this.stamp?.id ?? process.pid}.tmp`;
			fs.writeFileSync(temp, file.bytes);
			this.wrote();
			fs.renameSync(temp, target);
			this.wrote();
			entries.push({
				name: file.name,
				alt: file.alt ?? file.name,
				mimeType: file.mimeType,
				size: file.bytes.byteLength,
				addedAt,
				file: relative,
				...(commentId !== undefined && { commentId }),
			});
		}
		record.attachments = entries;
	}

	private checkAttachmentNames(files: readonly CommentAttachment[]): void {
		for (const file of files) {
			if (/[\\/\0]/.test(file.name) || file.name === '.' || file.name === '..') {
				throw new Error(
					`invalid attachment name ${JSON.stringify(file.name)}: a name is a base name, without a path separator (pass the file name only)`
				);
			}
		}
	}

	/**
	 * Replaces the text of a comment and sets its `editedAt`. A text equal to the current one (after trimming) writes
	 * nothing and answers `changed: false`.
	 */
	editComment(id: string, commentId: string, text: string): CommentEdit {
		return this.withWriteLock(() => {
			const normalizedText = normalizeCommentText(text);
			const record = this.get(id);
			const comments = record.comments ?? [];
			const existing = comments.find(c => c.id === commentId);
			if (existing === undefined) {
				throw new CommentNotFoundError(
					id,
					commentId,
					comments.map(c => c.id)
				);
			}
			if (existing.text === normalizedText) {
				if (this.stamp !== undefined && existing.editedAt === this.stamp.at) {
					// The replay of this edit: only the preview of the replaced text is still known.
					const oldText = this.logged(record, 'comment-edited', commentId)?.oldValue ?? existing.text;
					return { task: this.syncEntry(record), comment: existing, oldText, changed: true };
				}
				return { task: record, comment: existing, oldText: existing.text, changed: false };
			}
			const now = this.now();
			const edited: TaskComment = { ...existing, text: normalizedText, editedAt: now };
			record.comments = comments.map(c => (c.id === commentId ? edited : c));
			record.updatedAt = now;
			this.appendActivity(
				record,
				activityEntry(now, 'comment-edited', {
					field: commentId,
					oldValue: activityPreview(existing.text),
					newValue: activityPreview(normalizedText),
				})
			);
			this.persist(record);
			return { task: record, comment: edited, oldText: existing.text, changed: true };
		});
	}

	/** Removes a comment; the `comments` key goes with the last one. */
	removeComment(id: string, commentId: string): CommentChange {
		return this.withWriteLock(() => {
			const record = this.get(id);
			const comments = record.comments ?? [];
			const existing = comments.find(c => c.id === commentId);
			if (existing === undefined) {
				const done = this.logged(record, 'comment-removed', commentId);
				if (done !== undefined) {
					// The replay of this removal: only the preview of the removed text is still known.
					const comment: TaskComment = { id: commentId, at: done.at, text: done.oldValue ?? '' };
					return { task: this.syncEntry(record), comment };
				}
				throw new CommentNotFoundError(
					id,
					commentId,
					comments.map(c => c.id)
				);
			}
			const remaining = comments.filter(c => c.id !== commentId);
			if (remaining.length === 0) {
				delete record.comments;
			} else {
				record.comments = remaining;
			}
			record.updatedAt = this.now();
			this.appendActivity(
				record,
				activityEntry(record.updatedAt, 'comment-removed', {
					field: commentId,
					oldValue: activityPreview(existing.text),
				})
			);
			this.persist(record);
			return { task: record, comment: existing };
		});
	}

	/** Sets the priority (validated against the project's list when it has one). The same priority writes nothing. */
	setPriority(id: string, priority: string): TaskRecord {
		return this.withWriteLock(() => {
			const record = this.get(id);
			const normalized = normalizePriority(priority, this.priorities);
			if (record.priority === normalized) {
				return this.writtenByThis(record) ? this.syncEntry(record) : record;
			}
			const oldPriority = record.priority;
			record.priority = normalized;
			record.updatedAt = this.now();
			this.appendActivity(
				record,
				activityEntry(record.updatedAt, 'priority', { oldValue: oldPriority, newValue: normalized })
			);
			return this.saveWithIndexFields(record);
		});
	}

	/** Clears the priority (the project's default applies again). A task without one writes nothing. */
	clearPriority(id: string): TaskRecord {
		return this.withWriteLock(() => {
			const record = this.get(id);
			const oldPriority = record.priority;
			if (oldPriority === undefined) {
				return this.writtenByThis(record) ? this.syncEntry(record) : record;
			}
			delete record.priority;
			record.updatedAt = this.now();
			this.appendActivity(record, activityEntry(record.updatedAt, 'priority', { oldValue: oldPriority }));
			return this.saveWithIndexFields(record);
		});
	}

	/**
	 * Sets the assignee WITHOUT a lease (no expiry). Refused over a live lease of another name unless `force` or a matching
	 * `expected`. The same assignee without a lease writes nothing.
	 */
	setAssignee(id: string, assignee: string, options: { expected?: string | null; force?: boolean } = {}): TaskRecord {
		return this.withWriteLock(() => {
			const record = this.get(id);
			const normalized = normalizeAssignee(assignee);
			const legacy = this.stamp?.legacyAssignment === true;
			// The previous schema: the responsible person only, a live claim apart from it.
			const apart = legacy && record.claimUntil !== undefined;
			const current = apart ? record.formerAssignee : record.assignee;
			checkAssigneeExpectation(id, current, normalized, options.expected);
			if (current === normalized && (legacy || record.claimUntil === undefined)) {
				return this.writtenByThis(record) ? this.syncEntry(record) : record;
			}
			if (apart) record.formerAssignee = normalized;
			else {
				if (!legacy) {
					if (options.force !== true && options.expected === undefined) {
						assertNoLiveLease(id, record, this.now(), normalized);
					}
					dropLease(record);
				}
				record.assignee = normalized;
			}
			record.updatedAt = this.now();
			this.appendActivity(
				record,
				activityEntry(record.updatedAt, 'assignee', { oldValue: current, newValue: normalized })
			);
			return this.saveWithIndexFields(record);
		});
	}

	/** Removes the assignee. Refused over a live lease (see `release`). A task with no assignee writes nothing. */
	clearAssignee(id: string): TaskRecord {
		return this.withWriteLock(() => {
			const record = this.get(id);
			const legacy = this.stamp?.legacyAssignment === true;
			const apart = legacy && record.claimUntil !== undefined;
			const oldAssignee = apart ? record.formerAssignee : record.assignee;
			if (oldAssignee === undefined) {
				return this.writtenByThis(record) ? this.syncEntry(record) : record;
			}
			if (apart) delete record.formerAssignee;
			else {
				if (!legacy) {
					assertNoLiveLease(id, record, this.now());
					dropLease(record);
				}
				delete record.assignee;
			}
			record.updatedAt = this.now();
			this.appendActivity(record, activityEntry(record.updatedAt, 'assignee', { oldValue: oldAssignee }));
			return this.saveWithIndexFields(record);
		});
	}

	/**
	 * Claims a task for `request.claimedBy` under the rules of {@link decideClaim}, judged at `request.now` (the clock is the
	 * caller's). The check and the write happen under the project write lock, so two processes claiming the same task never both win.
	 */
	claim(id: string, request: ClaimRequest & { expected?: string | null }): ClaimChange {
		return this.withWriteLock(() => {
			const record = this.get(id);
			const normalized = normalizeClaimRequest(request);
			const done = this.logged(record, 'claim');
			if (done !== undefined && done.newValue === normalized.claimedBy) {
				this.syncEntry(record);
				const previous = done.oldValue;
				if (previous === undefined) return { task: record, outcome: 'claimed' };
				if (previous === normalized.claimedBy) return { task: record, outcome: 'renewed' };
				return { task: record, outcome: 'takeover', previousAssignee: previous };
			}
			const { expected, ...asked } = normalized as typeof normalized & { expected?: string | null };
			checkAssigneeExpectation(id, record.assignee, asked.claimedBy, expected);
			// An imposed write is applied on every node and replayed: the processes of this machine are never looked at.
			const decision = decideClaim(
				id,
				record,
				// A matching `expected` names the holder to take over.
				expected === undefined ? asked : { ...asked, force: true },
				this.stamp === undefined ? {} : { probeHolder: carriedHolderProbe(normalized.goneHolder) }
			);
			if (this.stamp?.legacyAssignment !== true) delete record.formerAssignee;
			else if (record.claimUntil === undefined && record.assignee !== undefined)
				record.formerAssignee = record.assignee;
			record.assignee = normalized.claimedBy;
			record.claimUntil = normalized.leaseUntil;
			// The holder of this claim replaces the previous one; a renewal that names none keeps the one the task has.
			if (normalized.holder !== undefined) record.holder = normalized.holder;
			else if (decision.outcome !== 'renewed') delete record.holder;
			record.updatedAt = this.now();
			this.appendActivity(
				record,
				activityEntry(record.updatedAt, 'claim', {
					field: normalized.leaseUntil,
					// A renewal has the holder on both sides: the activity reads "Lease renewed by <holder>".
					oldValue: decision.outcome === 'renewed' ? normalized.claimedBy : decision.previousAssignee,
					newValue: normalized.claimedBy,
				})
			);
			this.saveWithIndexFields(record);
			return { task: record, ...decision };
		});
	}

	/**
	 * The conditional unset: clears the assignee, its lease and the holder. A task assigned to nobody is a
	 * {@link TaskNotClaimedError}; with `claimedBy` (the expected assignee), another one needs `force`
	 * ({@link TaskReleaseRefusedError}); without either, a live lease refuses.
	 */
	release(id: string, options: { claimedBy?: string; force?: boolean } = {}): ReleaseChange {
		return this.withWriteLock(() => {
			const record = this.get(id);
			const legacy = this.stamp?.legacyAssignment === true;
			// The previous schema released a claim: a task that only had a responsible person held none.
			const holder = legacy && record.claimUntil === undefined ? undefined : record.assignee;
			if (holder === undefined) {
				const released = this.logged(record, 'release')?.oldValue;
				if (released !== undefined) {
					this.syncEntry(record);
					return { task: record, previousAssignee: released };
				}
				throw new TaskNotClaimedError(id);
			}
			if (options.force !== true) {
				if (options.claimedBy !== undefined) {
					const requestedBy = normalizeAssignee(options.claimedBy);
					if (requestedBy !== holder) {
						throw new TaskReleaseRefusedError(id, holder, requestedBy);
					}
				} else if (!legacy) {
					assertNoLiveLease(id, record, this.now());
				}
			}
			const former = legacy ? record.formerAssignee : undefined;
			dropLease(record);
			if (former === undefined) delete record.assignee;
			else record.assignee = former;
			record.updatedAt = this.now();
			this.appendActivity(record, activityEntry(record.updatedAt, 'release', { oldValue: holder }));
			this.saveWithIndexFields(record);
			return { task: record, previousAssignee: holder };
		});
	}

	/**
	 * Deletes a task by its full ID.
	 * Returns true if the task existed and was deleted, false if it was not found.
	 */
	deleteTask(id: string): boolean {
		return this.withWriteLock(() => {
			const filePath = this.taskFilePath(id);
			const present = fs.existsSync(filePath);
			// Under a stamp a deletion already started is finished: the index still names the task while something is left to do.
			if (!present && !(this.stamp !== undefined && this.indexMentions(id))) {
				return false;
			}
			if (present) {
				fs.unlinkSync(filePath);
				this.wrote();
			}
			const folder = path.join(path.dirname(this.tasksDir), ...attachmentFolder(id).split('/'));
			if (fs.existsSync(folder)) {
				fs.rmSync(folder, { recursive: true, force: true });
				this.wrote();
			}
			this.removeFromIndex(id);
			this.orphanChildrenOf(id);
			this.removeLinksTo(id);
			return true;
		});
	}

	private indexMentions(id: string): boolean {
		return this.readIndex().tasks.some(
			t => t.id === id || t.parentId === id || t.links?.some(l => l.target === id)
		);
	}

	// Links pointing to a deleted task would dangle: drop them from the tasks that held them.
	private removeLinksTo(targetId: string): void {
		for (const holder of this.readIndex().tasks.filter(t => t.links?.some(l => l.target === targetId))) {
			const record = this.get(holder.id);
			this.writeLinks(
				record,
				(record.links ?? []).filter(l => l.target !== targetId)
			);
		}
	}

	/**
	 * Breadth-first search along `type` links from `from` to `to`, over the whole graph in the index.
	 * Returns the path [from, ..., to], or undefined when `to` is unreachable.
	 */
	private findLinkPath(type: LinkType, from: string, to: string): string[] | undefined {
		const edges = new Map<string, string[]>();
		for (const task of this.readIndex().tasks) {
			const targets = (task.links ?? []).filter(l => l.type === type).map(l => l.target);
			if (targets.length > 0) {
				edges.set(task.id, targets);
			}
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

	// `kind` / `type` / `target`: the activity entry of a link the user added or removed; none when the link goes because its target was deleted.
	private writeLinks(
		record: TaskRecord,
		links: TaskLink[],
		kind?: 'link-added' | 'link-removed',
		type?: LinkType,
		target?: string
	): TaskRecord {
		if (links.length === 0) {
			delete record.links;
		} else {
			record.links = links;
		}
		record.updatedAt = this.now();
		if (kind !== undefined) {
			this.appendActivity(record, activityEntry(record.updatedAt, kind, { field: type, target }));
		}
		this.persist(record, entry => {
			if (links.length === 0) {
				delete entry.links;
			} else {
				entry.links = links;
			}
		});
		return record;
	}

	// Children of a deleted task become roots; their own subtrees stay attached to them.
	private orphanChildrenOf(parentId: string): void {
		for (const child of this.getChildren(parentId)) {
			const record = this.get(child.id);
			// The parent is already gone: nothing to mirror on it. A file already orphaned (a replayed deletion) only lacks its index.
			if (record.parentId === parentId) this.removeParent(child.id, { mirror: false });
			else this.syncEntry(record);
		}
	}

	private requireParent(parentId: string): void {
		if (!fs.existsSync(this.taskFilePath(parentId))) {
			throw new Error(`Parent task not found: ${parentId}`);
		}
	}

	/** Walks parentId links via the index; the visited guard turns a corrupted (cyclic) index into an error. */
	private ancestorIds(id: string): string[] {
		const parentOf = new Map(this.readIndex().tasks.map(t => [t.id, t.parentId]));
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

	private writeParent(record: TaskRecord, parentId: string | undefined, mirror = true): TaskRecord {
		const oldParentId = record.parentId;
		if (parentId === undefined) {
			delete record.parentId;
		} else {
			record.parentId = parentId;
		}
		record.updatedAt = this.now();
		if (oldParentId !== parentId) {
			this.appendActivity(
				record,
				activityEntry(record.updatedAt, 'parent', { oldValue: oldParentId, newValue: parentId })
			);
		}
		this.persist(record, entry => {
			if (parentId === undefined) {
				delete entry.parentId;
			} else {
				entry.parentId = parentId;
			}
		});
		if (mirror && oldParentId !== parentId) {
			this.mirrorParent(record.id, oldParentId, parentId);
		}
		return record;
	}

	private mirrorParent(childId: string, oldParentId: string | undefined, parentId: string | undefined): void {
		if (oldParentId !== undefined) this.logInverse(oldParentId, childId, 'child-removed', 'Parent');
		if (parentId !== undefined) this.logInverse(parentId, childId, 'child-added', 'Parent');
	}

	// The replay of a parent change cut after the task file: its index entry and the entries of the parents.
	private completeParent(record: TaskRecord, oldParentId: string | undefined): TaskRecord {
		this.syncEntry(record);
		this.mirrorParent(record.id, oldParentId, record.parentId);
		return record;
	}

	// Rewrites every mirrored field of the index entry from the record: what a replay does when only the task file was written.
	private syncEntry(record: TaskRecord): TaskRecord {
		return this.persist(
			record,
			entry => {
				entry.title = record.title;
				entry.status = record.status;
				const since = record.history.at(-1)?.timestamp;
				if (since !== undefined) entry.statusSince = since;
				for (const key of ['type', 'priority', 'assignee', 'claimUntil', 'parentId', 'links'] as const) {
					if (record[key] === undefined) delete entry[key];
					else Object.assign(entry, { [key]: record[key] });
				}
			},
			{ indexOnly: true }
		);
	}

	// The task file, then the mirrored fields of its index entry (priority, assignee, claimUntil; a field the record lacks leaves the entry).
	private saveWithIndexFields(record: TaskRecord): TaskRecord {
		return this.persist(record, entry => {
			for (const key of ['priority', 'assignee', 'claimUntil'] as const) {
				const value = record[key];
				if (value === undefined) {
					delete entry[key];
				} else {
					entry[key] = value;
				}
			}
		});
	}

	/**
	 * The ONE write of a changed task record: the task file, then its index entry in a single index write. The entry always gets
	 * the `updatedAt` of the record (the index is all the list reads); `mirror` sets the other index fields the change touched.
	 * Not for the mirror entries of `logInverse`: the other task's own fields did not change, so its `updatedAt` stays.
	 */
	private persist(
		record: TaskRecord,
		mirror?: (entry: TaskSummary) => void,
		options: { indexOnly?: boolean } = {}
	): TaskRecord {
		if (!options.indexOnly) {
			this.writeFile(this.taskFilePath(record.id), JSON.stringify(record, null, 2));
		}
		const index = this.readIndex();
		const entry = index.tasks.find(t => t.id === record.id);
		if (!entry) {
			throw new Error(`Task index out of sync: entry for "${record.id}" not found. The index may be corrupted.`);
		}
		entry.updatedAt = record.updatedAt;
		mirror?.(entry);
		this.writeIndex(index);
		return record;
	}

	private appendActivity(record: TaskRecord, entry: ActivityEntry): void {
		record.activity = [...(record.activity ?? []), entry];
	}

	/**
	 * The mirror entry of a link on the task it points to ("blocks" read from the other side). A second file, so not in the
	 * holder's write: the holder is saved first and a failure here says so. A vanished target gets none (it has no file).
	 * The target's `updatedAt` stays: none of its own fields changed.
	 */
	private logInverseLink(
		holderId: string,
		kind: 'link-added' | 'link-removed',
		type: LinkType,
		targetId: string
	): void {
		this.logInverse(targetId, holderId, kind, 'Link', type);
	}

	/**
	 * A mirror entry (`inverse`, `target` = the task that changed) on a SECOND task file, written after the change itself.
	 * A vanished task gets none; its `updatedAt` stays. `what` names the change in the failure message.
	 */
	private logInverse(
		mirrorId: string,
		changedId: string,
		kind: ActivityKind,
		what: 'Link' | 'Parent',
		field?: string
	): void {
		if (!fs.existsSync(this.taskFilePath(mirrorId))) {
			return;
		}
		try {
			const mirror = this.get(mirrorId);
			const at = this.now();
			const written = mirror.activity?.some(
				e => e.inverse && e.at === at && e.kind === kind && e.target === changedId && e.field === field
			);
			if (this.stamp !== undefined && written) {
				return;
			}
			this.appendActivity(mirror, activityEntry(at, kind, { field, target: changedId, inverse: true }));
			this.writeFile(this.taskFilePath(mirrorId), JSON.stringify(mirror, null, 2));
		} catch (err) {
			throw new Error(
				`${what} change saved on "${changedId}" but the activity entry of "${mirrorId}" could not be written: ${err instanceof Error ? err.message : String(err)}`
			);
		}
	}

	private ensureDirectory(): void {
		fs.mkdirSync(this.tasksDir, { recursive: true });
	}

	private taskFilePath(id: string): string {
		// Defense in depth: every public path resolves the id through the index first, but a file name built from an id must
		// never leave the tasks folder, whatever a future caller does.
		if (id === '' || id === '.' || id === '..' || /[\\/\0]/.test(id)) {
			throw new Error(
				`invalid task id ${JSON.stringify(id)}: an id is a file name and cannot contain a path separator or a NUL byte (list the ids with: task list)`
			);
		}
		return path.join(this.tasksDir, `${id}.json`);
	}

	private indexFilePath(): string {
		return path.join(this.tasksDir, '..', 'task-index.json');
	}

	private readIndex(): TaskIndex {
		const indexPath = this.indexFilePath();
		if (!fs.existsSync(indexPath)) {
			// A new index mirrors the type from its first entry: nothing to backfill.
			return { tasks: [], typesMirrored: true };
		}
		try {
			const index = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as TaskIndex;
			for (const entry of index.tasks)
				delete (readLegacyClaim(entry) as { formerAssignee?: string }).formerAssignee;
			return index;
		} catch (err) {
			throw new Error(`Corrupted task index: ${String(err)}`);
		}
	}

	private writeIndex(index: TaskIndex): void {
		this.ensureDirectory();
		this.writeFile(this.indexFilePath(), JSON.stringify(index, null, 2));
	}

	/**
	 * Fills `updatedAt` of the index entries that have none (an index written before the field existed) from the `updatedAt` of their
	 * task file. Same contract as `backfillStatusSince`: returns how many it filled, an unreadable file keeps its entry without a date,
	 * one index write under the write lock and only when something changed.
	 */
	backfillUpdatedAt(): number {
		return this.withWriteLock(() => {
			const index = this.readIndex();
			let filled = 0;
			for (const entry of index.tasks) {
				if (entry.updatedAt !== undefined) continue;
				try {
					const record = JSON.parse(fs.readFileSync(this.taskFilePath(entry.id), 'utf8')) as Pick<
						TaskRecord,
						'updatedAt'
					>;
					if (typeof record.updatedAt === 'string') {
						entry.updatedAt = record.updatedAt;
						filled += 1;
					}
				} catch {
					// An unreadable task file keeps its entry without a date: the caller says that, it is not this method's failure.
				}
			}
			if (filled > 0) this.writeIndex(index);
			return filled;
		});
	}

	/** True for an index written before the `type` of the entries was mirrored: `backfillType` has not run on it yet. */
	needsTypeBackfill(): boolean {
		return this.readIndex().typesMirrored !== true;
	}

	/**
	 * Gives every index entry the `type` of its task file (an index written before the field existed), then marks the index as mirrored:
	 * an absent `type` means "no type" from then on. Returns how many entries it filled. A task file that cannot be read keeps its
	 * entry without a type AND leaves the index unmarked, so the next process tries again (marking it would make that task "no type"
	 * for good once repaired); the entries read so far are still written. One index write, under the write lock, only when the index
	 * was not marked yet.
	 */
	backfillType(): number {
		return this.withWriteLock(() => {
			const index = this.readIndex();
			if (index.typesMirrored === true) return 0;
			let filled = 0;
			let skipped = 0;
			for (const entry of index.tasks) {
				try {
					const record = JSON.parse(fs.readFileSync(this.taskFilePath(entry.id), 'utf8')) as Pick<
						TaskRecord,
						'type'
					>;
					if (typeof record.type === 'string') {
						entry.type = record.type;
						filled += 1;
					}
				} catch {
					// An unreadable task file keeps its entry without a type and keeps the index unmarked (see above).
					skipped += 1;
				}
			}
			if (skipped === 0) index.typesMirrored = true;
			if (skipped === 0 || filled > 0) this.writeIndex(index);
			return filled;
		});
	}

	private addToIndex(summary: TaskSummary): void {
		const index = this.readIndex();
		index.tasks.push(summary);
		this.writeIndex(index);
	}

	/**
	 * Fills `statusSince` of the index entries that have none (an index written before the field existed) from the last entry of the
	 * history of their task file. Returns how many entries it filled; an entry whose file cannot be read is left as it is and the
	 * others are still filled. Writes the index once, under the write lock, and only when something changed.
	 */
	backfillStatusSince(): number {
		return this.withWriteLock(() => {
			const index = this.readIndex();
			let filled = 0;
			for (const entry of index.tasks) {
				if (entry.statusSince !== undefined) continue;
				try {
					const record = JSON.parse(fs.readFileSync(this.taskFilePath(entry.id), 'utf8')) as Pick<
						TaskRecord,
						'history'
					>;
					const last = record.history.at(-1)?.timestamp;
					if (last !== undefined) {
						entry.statusSince = last;
						filled += 1;
					}
				} catch {
					// An unreadable task file keeps its entry without a date: the caller says that, it is not this method's failure.
				}
			}
			if (filled > 0) this.writeIndex(index);
			return filled;
		});
	}

	private removeFromIndex(id: string): void {
		const index = this.readIndex();
		index.tasks = index.tasks.filter(t => t.id !== id);
		this.writeIndex(index);
	}
}
