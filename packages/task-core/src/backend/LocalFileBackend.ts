// The local adapter: today's synchronous TaskStore behind the async port (design 0.2). It DELEGATES: every rule (cycles,
// single duplicateOf, inverse links, activity, index mirror, errors) is the store's, so behaviour and bytes on disk are
// identical (LocalFileBackend.golden.test.ts). What it adds is the port's own surface: revisions, the expectedRevision
// check, getMany / listPage / listLabels and the capability declaration.
import * as crypto from 'node:crypto';

import { TaskNotFoundError } from '../errors.js';
import type { CommentAttachment } from '../commentAttachments.js';
import type { CommentChange, CommentEdit } from '../taskComments.js';
import { TaskStore } from '../TaskStore.js';
import type { LinkType, TaskRecord, TaskStatus, TaskStoreOptions, TaskSummary } from '../TaskStore.js';
import { checkAssigneeExpectation } from '../taskFields.js';
import { StaleRevisionError } from './backendErrors.js';
import {
	createWithFields,
	deleteSet,
	textWrite,
} from './compound.js';
import { LOCAL_CAPABILITIES } from './capabilities.js';
import type {
	AddCommentOptions,
	BackendClaimInput,
	BackendClaimResult,
	BackendReleaseResult,
	ReleaseOptions,
	BackendCommentChange,
	BackendCommentEdit,
	CreateTaskInput,
	LabelCount,
	ListQuery,
	Page,
	BackendDeleteResult,
	SetAssigneeOptions,
	TaskBackend,
	TextChange,
	WrittenRecord,
	VersionedRecord,
	WriteOptions,
} from './TaskBackend.js';

/** Content hash of a record as stored: any stored change gives another value, the same content the same value. */
export function revisionOf(record: TaskRecord): string {
	const { revision: _ignored, ...stored } = record as TaskRecord & { revision?: string };
	return crypto.createHash('sha256').update(JSON.stringify(stored)).digest('hex').slice(0, 16);
}

/** True for an ISO 8601 instant that round-trips (so it sorts as text like every other instant of a record). */
function isIsoInstant(text: string): boolean {
	const time = Date.parse(text);
	return !Number.isNaN(time) && new Date(time).toISOString() === text;
}

function versioned(record: TaskRecord): VersionedRecord {
	return { ...record, revision: revisionOf(record) };
}

/** A written record: the process that asked publishes the events. */
function written(record: TaskRecord): WrittenRecord {
	return { ...versioned(record), eventsBy: 'caller' };
}

function withVersion<T extends CommentChange | CommentEdit>(
	change: T
): Omit<T, 'task'> & { task: VersionedRecord; eventsBy: 'caller' } {
	return { ...change, task: versioned(change.task), eventsBy: 'caller' };
}

/**
 * The local backend over `tasksDir` (the index is `<tasksDir>/../task-index.json`). Outside task-core nothing names the
 * store class: callers ask for a backend (architecture.test.ts, NO_TASK_STORE_OUTSIDE_CORE).
 */
export function createLocalBackend(tasksDir: string, options: TaskStoreOptions = {}): LocalFileBackend {
	return new LocalFileBackend(new TaskStore(tasksDir, options));
}

export class LocalFileBackend implements TaskBackend {
	readonly kind = 'local' as const;
	readonly capabilities = LOCAL_CAPABILITIES;

	constructor(private readonly store: TaskStore) {}

	/**
	 * Compares the revision right before the write, both under the project write lock: the store is synchronous, so nothing of this
	 * process can slip in between, and the lock keeps the other task processes out as well.
	 */
	private checked<T>(id: string, options: WriteOptions | undefined, write: () => T): T {
		return this.store.withWriteLock(() => {
			const expected = options?.expectedRevision;
			if (expected !== undefined) {
				const actual = revisionOf(this.store.get(id));
				if (actual !== expected) {
					throw new StaleRevisionError(id, expected, actual);
				}
			}
			return write();
		});
	}

	/** Set once an index of an older version has been given its `statusSince`, `updatedAt` and `type` (a read of each task file lacking one, once). */
	private indexFieldsChecked = false;

	/** The index entries; the first call of this backend fills the `statusSince` and `updatedAt` an older index lacks. */
	private summaries(): TaskSummary[] {
		if (!this.indexFieldsChecked) {
			// The flag is set only once the backfills ended: a thrown one (write lock timeout, read-only folder) fails this read loudly and
			// the next read of the same process tries again, instead of serving an index without the fields from then on.
			const entries = this.store.list();
			if (entries.some(entry => entry.statusSince === undefined)) this.store.backfillStatusSince();
			if (entries.some(entry => entry.updatedAt === undefined)) this.store.backfillUpdatedAt();
			if (this.store.needsTypeBackfill()) this.store.backfillType();
			this.indexFieldsChecked = true;
		}
		return this.store.list();
	}

	// ---- reads: records ----
	async list(): Promise<TaskSummary[]> {
		return this.summaries();
	}

	async listPage(query: ListQuery = {}): Promise<Page<TaskSummary>> {
		const { parentId, statusIn, text, limit, cursor } = query;
		if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
			throw new Error(`Invalid page request: limit must be a positive integer (got ${String(limit)})`);
		}
		let offset = 0;
		if (cursor !== undefined) {
			if (!/^\d+$/.test(cursor)) {
				throw new Error(
					`Invalid page request: cursor "${cursor}" was not issued by this backend; use the nextCursor of a previous page`
				);
			}
			offset = Number(cursor);
		}
		const needle = text?.toLowerCase();
		const matching = this.summaries().filter(task => {
			if (parentId === null && task.parentId !== undefined) return false;
			if (typeof parentId === 'string' && task.parentId !== parentId) return false;
			if (statusIn !== undefined && !statusIn.includes(task.status)) return false;
			return needle === undefined || task.title.toLowerCase().includes(needle);
		});
		if (limit === undefined) {
			return { items: matching.slice(offset) };
		}
		const items = matching.slice(offset, offset + limit);
		return offset + limit < matching.length ? { items, nextCursor: String(offset + limit) } : { items };
	}

	async get(id: string): Promise<VersionedRecord> {
		return versioned(this.store.get(id));
	}

	async getMany(ids: readonly string[]): Promise<VersionedRecord[]> {
		return ids.map(id => versioned(this.store.get(id)));
	}

	async findByPrefix(prefix: string): Promise<VersionedRecord> {
		return versioned(this.store.findByPrefix(prefix));
	}

	async resolve(prefix: string): Promise<VersionedRecord> {
		// A local file holds the whole record: reading it is the same one read.
		return this.findByPrefix(prefix);
	}

	async listLabels(): Promise<LabelCount[]> {
		const counts = new Map<string, number>();
		for (const summary of this.store.list()) {
			for (const label of new Set(this.store.get(summary.id).labels ?? [])) {
				counts.set(label, (counts.get(label) ?? 0) + 1);
			}
		}
		return [...counts]
			.map(([label, count]) => ({ label, count }))
			.sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
	}

	// ---- reads: graph ----
	async getLinks(id: string) {
		return this.store.getLinks(id);
	}

	async getLinksLenient(id: string) {
		return this.store.getLinksLenient(id);
	}

	async getOpenBlockers(id: string, isTerminal: (status: TaskStatus) => boolean) {
		return this.store.getOpenBlockers(id, isTerminal);
	}

	async getUnblockedBy(blockerId: string, isTerminal: (status: TaskStatus) => boolean) {
		return this.store.getUnblockedBy(blockerId, isTerminal);
	}

	async getChildren(id: string) {
		return this.store.getChildren(id);
	}

	async getTree(id: string) {
		return this.store.getTree(id);
	}

	async getForest(options: { parentId?: string; predicate?: (task: TaskSummary) => boolean } = {}) {
		return this.store.getForest(options);
	}

	async getDescendants(id: string) {
		return this.store.getDescendants(id);
	}

	async getFullTree(id: string) {
		return this.store.getFullTree(id);
	}

	async getAncestors(id: string) {
		return this.store.getAncestors(id);
	}

	// ---- writes: fields ----
	async create(input: CreateTaskInput): Promise<WrittenRecord> {
		if (input.createdAt !== undefined && !isIsoInstant(input.createdAt)) {
			throw new Error(
				`createdAt "${input.createdAt}" is not an ISO 8601 instant (for example 2026-11-09T10:00:00.000Z)`
			);
		}
		return createWithFields(this, input, async base =>
			versioned(this.store.create(base.title, base.status, base.parentId, base.description, base.createdAt))
		);
	}

	async setText(id: string, change: TextChange, options?: WriteOptions): Promise<WrittenRecord> {
		return textWrite(this, id, change, options);
	}

	async updateStatus(id: string, status: TaskStatus, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.updateStatus(id, status)));
	}

	async setTitle(id: string, title: string, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.setTitle(id, title)));
	}

	async setDescription(id: string, description: string, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.setDescription(id, description)));
	}

	async setType(id: string, type: string, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.setType(id, type)));
	}

	async clearType(id: string, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.clearType(id)));
	}

	async addLabel(id: string, label: string, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.addLabel(id, label)));
	}

	async removeLabel(id: string, label: string, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.removeLabel(id, label)));
	}

	async setMeta(id: string, key: string, value: string, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.setMeta(id, key, value)));
	}

	async removeMeta(id: string, key: string, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.removeMeta(id, key)));
	}

	// ---- writes: priority, assignee, claim ----
	async setPriority(id: string, priority: string, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.setPriority(id, priority)));
	}

	async clearPriority(id: string, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.clearPriority(id)));
	}

	async setAssignee(id: string, assignee: string, options?: SetAssigneeOptions): Promise<WrittenRecord> {
		return written(
			this.checked(id, options, () => {
				// Under the write lock: nothing can change the assignee between the comparison and the write.
				if (options?.expected !== undefined) {
					checkAssigneeExpectation(id, this.store.get(id).assignee, assignee, options.expected);
				}
				return this.store.setAssignee(id, assignee);
			})
		);
	}

	async clearAssignee(id: string, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.clearAssignee(id)));
	}

	async claim(id: string, input: BackendClaimInput): Promise<BackendClaimResult> {
		const { expectedRevision, ...request } = input;
		const change = this.checked(id, { expectedRevision }, () => this.store.claim(id, request));
		return { ...change, task: versioned(change.task), eventsBy: 'caller' };
	}

	async release(id: string, options: ReleaseOptions = {}): Promise<BackendReleaseResult> {
		const { expectedRevision, ...rest } = options;
		const change = this.checked(id, { expectedRevision }, () => this.store.release(id, rest));
		return { ...change, task: versioned(change.task), eventsBy: 'caller' };
	}

	// ---- writes: graph ----
	async setParent(id: string, parentId: string, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.setParent(id, parentId)));
	}

	async removeParent(id: string, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.removeParent(id)));
	}

	async addLink(id: string, type: LinkType, targetId: string, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.addLink(id, type, targetId)));
	}

	async removeLink(id: string, type: LinkType, targetId: string, options?: WriteOptions): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.removeLink(id, type, targetId)));
	}

	// ---- writes: comments ----
	async addComment(id: string, text: string, options?: AddCommentOptions): Promise<BackendCommentChange> {
		const attachments = options?.attachments ?? [];
		const change = withVersion(
			this.checked(id, options, () => this.store.addComment(id, text, options?.author, attachments))
		);
		if (attachments.length === 0) {
			return change;
		}
		// The stored entries of THIS comment, as `url` = absolute path on this machine.
		const stored = (change.task.attachments ?? []).filter(a => a.commentId === change.comment.id);
		return {
			...change,
			attachments: stored.map(a => ({ name: a.name, alt: a.alt, url: this.store.attachmentPath(a) })),
		};
	}

	async addAttachments(
		id: string,
		attachments: readonly CommentAttachment[],
		options?: WriteOptions
	): Promise<WrittenRecord> {
		return written(this.checked(id, options, () => this.store.addAttachments(id, attachments)));
	}

	async editComment(
		id: string,
		commentId: string,
		text: string,
		options?: WriteOptions
	): Promise<BackendCommentEdit> {
		return withVersion(this.checked(id, options, () => this.store.editComment(id, commentId, text)));
	}

	async removeComment(id: string, commentId: string, options?: WriteOptions): Promise<BackendCommentChange> {
		return withVersion(this.checked(id, options, () => this.store.removeComment(id, commentId)));
	}

	// ---- delete ----
	async deleteTasks(ids: readonly string[]): Promise<BackendDeleteResult> {
		return deleteSet(this.kind, ids, id => this.deleteTask(id));
	}

	async deleteTask(id: string, options?: WriteOptions): Promise<boolean> {
		try {
			return this.checked(id, options, () => this.store.deleteTask(id));
		} catch (error) {
			// A task already gone has no revision to compare: the store answers false for it, so does the port.
			if (error instanceof TaskNotFoundError) {
				return false;
			}
			throw error;
		}
	}
}
