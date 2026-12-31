// The async port every task store implements (design 1.1/1.2). Types only: no Node module is imported here, so a
// forge or remote adapter can be written against it without the local file API (architecture.test.ts checks it).
//
// v0 mirrors the operations of the synchronous TaskStore one for one (same names, same errors), so moving a caller
// is `await` and nothing else. Two shape changes, both deliberate:
//  - `create` takes one object (the positional list grew by one optional every time);
//  - `updateStatus` has no `existing` record (the backend re-reads; a remote cannot mutate the caller's object).
// Domain rules (cycles, single duplicateOf, inverse links, activity entries) still live in the local TaskStore; step 0.7
// of the design lifts them into a shared layer over a thinner port.
import type { ClaimOutcome, ClaimRequest } from '../tasks/taskFields.js';
import type { CommentAttachment, UploadedAttachment } from '../tasks/commentAttachments.js';
import type { CommentChange, CommentEdit } from '../tasks/taskComments.js';
import type { OperationStamp } from '../operations/operationStamp.js';
import type { ShareableConfig } from '../config/configSections.js';
import type {
	LinkType,
	TaskLink,
	TaskLinks,
	TaskRecord,
	TaskStatus,
	TaskSummary,
	TaskTreeNode,
} from '../store/TaskStore.js';
import type { BackendCapabilities, BackendKind } from './capabilities.js';

/** A record read or written through a backend. `revision` is opaque: hand it back as `expectedRevision` to detect a concurrent change. Never stored. */
export type VersionedRecord = TaskRecord & {
	readonly revision: string;
	/**
	 * Set by a backend that reads through a cache, ONLY when part of the record was served from the cache after the server could
	 * not be asked (offline, rate limited): `cachedAt` is the oldest instant of the data used. Absent on a fresh read.
	 */
	/** Files kept with the task that this backend cannot carry (`remote`): their number. `task migrate` counts them as a loss. */
	readonly withheldFiles?: number;
	readonly stale?: true;
	readonly cachedAt?: string;
};

/**
 * What {@link TaskBackend.resolve} answers: the fields of a task a use case reads to name it and to know the value a write is about
 * to replace. Not its links, history, activity or comments (a backend that holds them elsewhere than in the task itself does not
 * fetch them for this). Every {@link VersionedRecord} is a ResolvedTask.
 */
export type ResolvedTask = Pick<
	VersionedRecord,
	| 'id'
	| 'title'
	| 'description'
	| 'status'
	| 'parentId'
	| 'type'
	| 'labels'
	| 'meta'
	| 'priority'
	| 'assignee'
	| 'claimUntil'
	| 'createdAt'
	| 'updatedAt'
	| 'revision'
>;

/** Who publishes the events of a write: the process that asked for it, or the one that applies it (a distributed write). */
export type EventPublisher = 'caller' | 'applier';

/** On every write result: who publishes its events. Use cases obey it. */
export interface Published {
	readonly eventsBy: EventPublisher;
}

/** The record a write answers. */
export type WrittenRecord = VersionedRecord &
	Published & {
		/** A keyed create whose task an earlier attempt had made. */
		readonly duplicate?: boolean;
	};

/** What `setText` changes: at least one of the two. An empty description removes it. */
export interface TextChange {
	title?: string;
	description?: string;
}

/** `setAssignee` only when the stored assignee matches: a name, or `null` for nobody. Absent: no condition. */
export type SetAssigneeOptions = WriteOptions & { expected?: string | null; force?: boolean };

/** What `deleteTasks` answers: the ids really deleted, in the order given. */
export interface BackendDeleteResult extends Published {
	deleted: string[];
}

/** What every write takes. */
export interface StampOptions {
	/**
	 * The imposed id, time and author of the operation (capability `imposedStamps`): ids and timestamps derive from it, and the same
	 * call replayed ends as one uncut run. A replayed result may hold less than the first one (a removed comment, deleted ids):
	 * whoever republishes events keeps them from before the first call. Absent: ids and time are the storage's.
	 */
	stamp?: OperationStamp;
}

/** Options of every write that changes an existing task. */
export interface WriteOptions extends StampOptions {
	/**
	 * The `revision` of the record as the caller read it. When it differs from the stored one the write is refused with
	 * StaleRevisionError (a TaskConflictError of kind `stale`) before anything is written. Absent = last write wins, as today.
	 * A backend whose `capabilities.concurrency` is `none` answers UnsupportedByBackendError when it is given.
	 */
	expectedRevision?: string;
}

export interface ListQuery {
	/** A task id: its direct children; `null`: root tasks only; absent: no filter. */
	parentId?: string | null;
	statusIn?: readonly TaskStatus[];
	/** Case-insensitive substring of the title (the index holds titles only). Needs `capabilities.search` other than `none`. */
	text?: string;
	/** Positive integer. Absent = everything in one page. */
	limit?: number;
	/** The `nextCursor` of the previous page. Opaque to callers. */
	cursor?: string;
}

export interface Page<T> {
	items: T[];
	/** Absent on the last page. */
	nextCursor?: string;
}

export interface LabelCount {
	label: string;
	/** Number of tasks (open or closed) carrying the label. */
	count: number;
}

export interface CreateTaskInput {
	title: string;
	status: TaskStatus;
	parentId?: string;
	/** Stored only when it differs from the title. */
	description?: string;
	/**
	 * ISO 8601 instant of the creation, for a task that existed elsewhere before (a migration). Honoured only by a backend whose
	 * traits say `keepsCreatedAt`; any other ignores it. Absent: now.
	 */
	createdAt?: string;
	// The rest of a compound create: ONE operation for one user action. A backend writes all of it or says what it did not
	// (PartialCreateError); one that cannot hold a field refuses before anything is written.
	priority?: string;
	/** Who asked (already normalized); stored as metadata. */
	requester?: string;
	/** UTC ISO instant before which the task is not offered; stored as metadata. */
	notBefore?: string;
	/** Files kept with the task (capability `taskAttachments`). */
	attachments?: readonly CommentAttachment[];
	/**
	 * Only given to a storage that submits its writes elsewhere: the key travels with the create and the applier dedupes it. Any
	 * other storage ignores it (the journal in front of it dedupes).
	 */
	idempotencyKey?: string;
}

/**
 * What {@link TaskBackend.createMigrated} takes: a creation that also carries the fields a migration would otherwise write one call
 * at a time right after it. Every field is optional; a backend writes the ones it can write IN the creation and leaves the others
 * unwritten, and the caller completes what the record it gets back lacks.
 */
export interface MigratedCreateInput extends Omit<CreateTaskInput, 'requester' | 'notBefore' | 'attachments'> {
	/** A type the project accepts. */
	type?: string;
	/** Plain labels (never a status, type, priority or metadata label: those have their own fields). */
	labels?: readonly string[];
	/** Metadata, the migration marker included. A backend without metadata is never given any. */
	meta?: Readonly<Record<string, string>>;
}

export interface BackendCommentChange extends Omit<CommentChange, 'task'>, Published {
	task: VersionedRecord;
	/** What was stored for the attachments of an `addComment` (capability `commentAttachments`); absent when there were none. */
	attachments?: UploadedAttachment[];
}

/** What `addComment` takes besides the revision: the author (a backend may refuse it) and the images to store with the comment. */
export type AddAttachmentsOptions = WriteOptions & {
	/**
	 * Stores only the files whose content the task does not hold yet (the repeat of a keyed create). A stored file that cannot be read,
	 * named like a file to store, refuses the write. Honoured by the local store, inside its write lock.
	 */
	skipHeld?: boolean;
};

export type AddCommentOptions = WriteOptions & {
	author?: string;
	/** Needs the capability `commentAttachments`; a backend without it throws UnsupportedByBackendError, it never drops them. */
	attachments?: readonly CommentAttachment[];
};

export interface BackendCommentEdit extends Omit<CommentEdit, 'task'>, Published {
	task: VersionedRecord;
}

/** What `claim` takes: the claim rules' input (see ClaimRequest) and the revision the caller read, if it wants the write refused when the task changed. */
export type BackendClaimInput = ClaimRequest & WriteOptions & { expected?: string | null };

/** What `claim` answers: the saved task, how it went, and who held the task before a takeover. */
export interface BackendClaimResult extends Published {
	task: VersionedRecord;
	outcome: ClaimOutcome;
	previousAssignee?: string;
	/** A live lease was taken because the process of its holder is gone: says which (see decideClaim). */
	takeoverReason?: string;
	/** Things the caller must hear about: the claim was written, but part of what it asked was not (a server that cannot keep the holder). */
	warnings?: string[];
}

/** Options of `release`: with `claimedBy`, a holder other than it needs `force`. */
export interface ReleaseOptions extends WriteOptions {
	claimedBy?: string;
	force?: boolean;
}

/** What `release` answers: the saved task and who held it. */
export interface BackendReleaseResult extends Published {
	task: VersionedRecord;
	previousAssignee: string;
}

/** One label a project needs in the remote system, and why. */
export interface LabelSyncEntry {
	name: string;
	kind: 'status' | 'type' | 'priority' | 'deleted';
	why: string;
}

/** What `task labels sync` did (or, with `dryRun`, would do). */
export interface LabelSyncReport {
	dryRun: boolean;
	/** Every label the configuration needs. */
	wanted: LabelSyncEntry[];
	/** The names created (dry run: that would be). */
	created: string[];
	/** The names that were already there. */
	existing: string[];
	/** What else the person should know (labels that are created on demand). */
	notes: string[];
}

export interface TaskBackend {
	readonly kind: BackendKind;
	readonly capabilities: BackendCapabilities;

	// ---- reads: records ----
	/** Every task summary (the index). Prefer {@link listPage} for a backend that may hold many tasks. */
	list(): Promise<TaskSummary[]>;
	listPage(query?: ListQuery): Promise<Page<TaskSummary>>;
	/** Throws TaskNotFoundError. */
	get(id: string): Promise<VersionedRecord>;
	/** In the order of `ids`; throws TaskNotFoundError for the first missing one. Avoids N round trips on a remote backend. */
	getMany(ids: readonly string[]): Promise<VersionedRecord[]>;
	/** Throws TaskNotFoundError or AmbiguousTaskPrefixError. A backend with `capabilities.ids` = `assigned` accepts exact ids only. */
	findByPrefix(prefix: string): Promise<VersionedRecord>;
	/**
	 * Same resolution and same errors as {@link findByPrefix}, answering only the {@link ResolvedTask} fields. For the use cases that
	 * need an id, or the current status / type / labels / meta / parent / title / description of a task before they write it; a use
	 * case that shows the record, its history, activity, comments or links calls `findByPrefix` or `get`. A backend whose full record
	 * costs more than its fields (github: the timeline, the comments, the dependencies are separate requests) answers this with less.
	 */
	resolve(prefix: string): Promise<ResolvedTask>;
	/** Every label in use, most used first, then by name. Needs `capabilities.labels`. */
	listLabels(): Promise<LabelCount[]>;

	// ---- reads: graph (parent/child and links) ----
	getLinks(id: string): Promise<TaskLinks>;
	getLinksLenient(id: string): Promise<{ links: TaskLinks; dangling: TaskLink[] }>;
	getOpenBlockers(id: string, isTerminal: (status: TaskStatus) => boolean): Promise<TaskSummary[]>;
	getUnblockedBy(blockerId: string, isTerminal: (status: TaskStatus) => boolean): Promise<TaskSummary[]>;
	getChildren(id: string): Promise<TaskSummary[]>;
	getTree(id: string): Promise<TaskTreeNode>;
	getForest(options?: { parentId?: string; predicate?: (task: TaskSummary) => boolean }): Promise<TaskTreeNode[]>;
	getDescendants(id: string): Promise<TaskSummary[]>;
	getFullTree(id: string): Promise<TaskTreeNode>;
	getAncestors(id: string): Promise<TaskSummary[]>;

	// ---- writes: fields ----
	create(input: CreateTaskInput, options?: StampOptions): Promise<WrittenRecord>;
	/** Title and/or description in one operation. */
	setText(id: string, change: TextChange, options?: WriteOptions): Promise<WrittenRecord>;
	updateStatus(id: string, status: TaskStatus, options?: WriteOptions): Promise<WrittenRecord>;
	setTitle(id: string, title: string, options?: WriteOptions): Promise<WrittenRecord>;
	setDescription(id: string, description: string, options?: WriteOptions): Promise<WrittenRecord>;
	setType(id: string, type: string, options?: WriteOptions): Promise<WrittenRecord>;
	clearType(id: string, options?: WriteOptions): Promise<WrittenRecord>;
	addLabel(id: string, label: string, options?: WriteOptions): Promise<WrittenRecord>;
	removeLabel(id: string, label: string, options?: WriteOptions): Promise<WrittenRecord>;
	setMeta(id: string, key: string, value: string, options?: WriteOptions): Promise<WrittenRecord>;
	removeMeta(id: string, key: string, options?: WriteOptions): Promise<WrittenRecord>;

	// ---- writes: graph ----
	setParent(id: string, parentId: string, options?: WriteOptions): Promise<WrittenRecord>;
	removeParent(id: string, options?: WriteOptions): Promise<WrittenRecord>;
	addLink(id: string, type: LinkType, targetId: string, options?: WriteOptions): Promise<WrittenRecord>;
	removeLink(id: string, type: LinkType, targetId: string, options?: WriteOptions): Promise<WrittenRecord>;

	// ---- writes: comments ----
	addComment(id: string, text: string, options?: AddCommentOptions): Promise<BackendCommentChange>;
	editComment(id: string, commentId: string, text: string, options?: WriteOptions): Promise<BackendCommentEdit>;
	removeComment(id: string, commentId: string, options?: WriteOptions): Promise<BackendCommentChange>;

	// ---- optional: getting ready for a read that depends on a fact a plain read may not carry ----
	/**
	 * Makes the reads that follow carry the named facts (`priority`: the effective priority of every task). May do requests; failing
	 * loudly is allowed (the error says how to fix it). Absent = nothing to do: the caller must not call it then. A dispatch read (an
	 * order, a priority filter, `available`, an assignee filter) calls it before listing.
	 */
	prepare?(needs: { priority?: boolean }): Promise<void>;

	// ---- optional: a creation that carries its fields (only a backend where each field is a call of its own) ----
	/**
	 * Creates the task with the fields of {@link MigratedCreateInput} in the SAME call where the backend can (github: the type, label,
	 * priority-as-label and metadata-in-the-body ride in the one create request). Only `task migrate` calls it, and only for a backend
	 * whose `BackendTraits.foldsCreate` says so: the caller never guesses from the member being there (a lazy wrapper cannot tell
	 * before it opens the backend). What the returned record lacks of the input was not written: the caller writes it. The same
	 * errors as `create`, raised BEFORE any request when the input could not be written (a label name the backend refuses...).
	 */
	createMigrated?(input: MigratedCreateInput): Promise<WrittenRecord>;

	// ---- optional: priority, assignee and claim (capabilities `priority`, `assignee`, `claim`) ----
	// Optional so that a backend written before them keeps compiling. A backend WITHOUT the capability must still implement them,
	// answering UnsupportedByBackendError (the contract suite fails a backend that lacks the method).
	/** Sets the priority; validated against the project's list when the backend was given one. The same value writes nothing. */
	setPriority?(id: string, priority: string, options?: WriteOptions): Promise<WrittenRecord>;
	/** Removes the priority (the project's default applies again). A task without one writes nothing. */
	clearPriority?(id: string, options?: WriteOptions): Promise<WrittenRecord>;
	/** Sets the assignee without a lease; refused over a live lease of another name unless `force` or a matching `expected`. */
	setAssignee?(id: string, assignee: string, options?: SetAssigneeOptions): Promise<WrittenRecord>;
	/** Removes the assignee; refused over a live lease. A task with no assignee writes nothing. */
	clearAssignee?(id: string, options?: WriteOptions): Promise<WrittenRecord>;
	/**
	 * Claims a task under a lease: check and write are one step (local: under the project write lock; remote: the server queue).
	 * The clock is the caller's (`input.now`). Refused with TaskClaimedError (a TaskConflictError) while someone else holds a live lease.
	 */
	claim?(id: string, input: BackendClaimInput): Promise<BackendClaimResult>;
	/** The conditional unset (`claimedBy` = the expected assignee, or `force`): clears the assignee and its lease. */
	release?(id: string, options?: ReleaseOptions): Promise<BackendReleaseResult>;

	// ---- optional: files kept with the task ----
	/** Stores files with the task itself (capability `taskAttachments`); every file is checked before any is written. */
	addAttachments?(
		id: string,
		attachments: readonly CommentAttachment[],
		options?: AddAttachmentsOptions
	): Promise<WrittenRecord>;

	// ---- delete ----
	/** True when the task existed and was removed (or closed, `capabilities.delete` = `close-only`), false when it was not found. */
	deleteTask(id: string, options?: WriteOptions): Promise<boolean>;

	/**
	 * The tasks of a set, one operation, in the order given; an unknown id is left out of `deleted`. A failure after a first deletion
	 * throws PartialDeleteSetError.
	 */
	deleteTasks(ids: readonly string[], options?: StampOptions): Promise<BackendDeleteResult>;

	// ---- optional: only a backend that keeps labels in a remote system ----
	/** Creates the labels the project's configuration needs (colour and description included); never deletes or changes one. */
	syncLabels?(options: { dryRun?: boolean }): Promise<LabelSyncReport>;

	// ---- optional: only a storage that sends its writes to other machines ----
	/** Sends the shareable config so that every machine holds the same. */
	syncConfig?(config: ShareableConfig): Promise<Published>;
}
