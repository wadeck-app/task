// Types of `task migrate` (design 1.8 of .claude/plans/2026-11-08_storage-strategies.md): the endpoints, the options, the plan, the loss
// table, the result. The engine (migrateRun.ts) is adapter-agnostic: it sees two TaskBackends, never a CLI or a plugin.
import type { BackendTraits, TaskBackend } from '@wadeck-app/task-core';

import type { TaskEvent } from '../events/events.js';
import type { CheckLine, ProjectFacts, ReadNotice } from '../plugins/kinds.js';

/**
 * Every kind of loss the plan can report, by the name `--allow-loss` takes. A kind with a colon belongs to a group (`links`, `hierarchy`):
 * allowing the group allows every kind of it; `all` allows every kind.
 */
export const LOSS_KINDS = [
	'status',
	'status-outcome',
	'type',
	'labels',
	'meta',
	'priority',
	'assignee',
	'lease',
	'comments',
	'attachments',
	'history',
	'created-at',
	'marker',
	'text-length',
	'hierarchy:unsupported',
	'hierarchy:depth',
	'hierarchy:children',
	'hierarchy:orphan',
	'hierarchy:cycle',
	'hierarchy:excluded',
	'links:blockedBy',
	'links:duplicateOf',
	'links:causedBy',
	'links:dangling',
	'links:excluded',
] as const;
export type LossKind = (typeof LOSS_KINDS)[number];

/** The groups `--allow-loss` accepts besides the kinds themselves. */
export const LOSS_GROUPS = ['hierarchy', 'links', 'all'] as const;

/** How the comments of a task are written: one comment each (the default), one digest per task, or none. */
export const COMMENTS_MODES = ['each', 'digest', 'none'] as const;
export type CommentsMode = (typeof COMMENTS_MODES)[number];

/**
 * A subset of the source tasks (phase 2). Absent or without any member: every task, as always. A task the journal already knows (an
 * earlier run created it) stays in the run whatever the selection says; the selection only decides which NEW tasks join.
 */
export interface MigrationSelection {
	/** Only the tasks in a non-terminal status of the SOURCE project. Excludes `statuses`. */
	onlyOpen?: boolean;
	/** Only the tasks in these statuses of the source project. Excludes `onlyOpen`. */
	statuses?: readonly string[];
	/** Only these source task ids. */
	ids?: readonly string[];
	/** At most this many tasks written by the run, the first ones in plan order (parents first), the unfinished ones of the journal counted. */
	limit?: number;
}

/** One side of a migration: a project, its backend and what the backend keeps. */
export interface MigrationEndpoint {
	/** The registry project: `id` qualifies the task ids (`<id>/<task>`) and names the journal. */
	project: { id: string; name: string; path?: string };
	backend: TaskBackend;
	/** The statuses (config order) and types the project accepts: a task keeps its status only where the target has it. */
	facts: ProjectFacts;
	/** What the backend keeps and its limits; a backend that says nothing keeps nothing. */
	traits: BackendTraits;
	/** What the reads since the last call want the user to know (a cache served after a failure...). Absent: none. */
	takeNotices?: () => ReadNotice[];
}

export interface MigrationOptions {
	/** Read, plan, print: no write on either backend, no journal, no lock. */
	dryRun: boolean;
	/** Continue a journal that a previous run left unfinished. */
	resume: boolean;
	/** Loss kinds (or groups, or `all`) the person accepted. */
	allowLoss: readonly string[];
	/** Also deliver the per-task events the same writes would have raised in an ordinary session. */
	emitEvents: boolean;
	/** Write one note comment per task with its creation instant and its status history (so those are not lost). */
	historyComment: boolean;
	/** In place only: switch even when the read-back finds differences that cannot clear (a forge normalising a text). They are recorded. */
	acceptDifferences?: boolean;
	/** In place only, with resume: continue an unfinished run with a draft whose target definition changed, when the storage location is the same. */
	acceptDraftChange?: boolean;
	/** In place only: go on although the target already holds tasks nothing of this migration claims (they stay, the copies may duplicate them). Recorded in the journal. */
	allowNonEmptyTarget?: boolean;
	/** A subset of the source (see {@link MigrationSelection}); absent: every task. */
	selection?: MigrationSelection;
	/** How comments are written; absent: `each`. */
	comments?: CommentsMode;
}

export const DEFAULT_MIGRATION_OPTIONS: MigrationOptions = {
	dryRun: false,
	resume: false,
	allowLoss: [],
	emitEvents: false,
	historyComment: false,
};

/** One thing the target cannot represent, with the tasks it concerns (source ids). */
export interface LossRow {
	kind: LossKind;
	/** Number of items (tasks, labels, links, comments...) lost; what is counted is in `text`. */
	count: number;
	/** The source tasks concerned, at most {@link LOSS_IDS_MAX}. */
	taskIds: string[];
	text: string;
	/** What to do instead of accepting the loss. */
	fix: string;
	/** True when `--allow-loss` covers this kind. */
	allowed: boolean;
}

export const LOSS_IDS_MAX = 20;

export interface MigrationEstimate {
	/** Port writes the run will make (creates, fields, links, comments). */
	writes: number;
	/** Requests to the target system (0 for a local target). */
	requests: number;
	seconds: number;
	/** The hourly request quota of the target system, when it has one. */
	quotaPerHour?: number;
	/** At least this many hours in all: the time at the pace of the writes, or what the cap on requests that change the target asks for. Absent for a target with no cost. */
	hours?: number;
	/** The cap on requests that change the target, per hour, when it has one (GitHub: 500). */
	contentCapPerHour?: number;
	/** The cap on requests that change the target, per minute, when it has one (GitHub: 80). */
	contentCapPerMinute?: number;
}

/** `stopped`: in place, everything was written but the source changed meanwhile: nothing was switched, `--resume` continues. */
export type MigrationStatus =
	| 'dry-run'
	| 'blocked'
	| 'completed'
	| 'rate-limited'
	| 'failed'
	| 'stopped'
	/** In place, with a selection that leaves tasks out: what was selected is copied and verified, the config was NOT switched. */
	| 'partial';

export interface MigrationCounts {
	/** Tasks read from the source. */
	source: number;
	/** Tasks created on the target by this run. */
	created: number;
	/** Tasks an earlier run had created and this run finished (fields, links, comments). */
	resumed: number;
	/** Tasks already fully migrated: nothing done. */
	skipped: number;
	/** Tasks the run stopped on (0 or 1: it stops at the first failure). */
	failed: number;
	/** Tasks not reached because the run stopped. */
	remaining: number;
}

/** What a selection did (present only when the run has one). */
export interface SelectionReport {
	/** Tasks read from the source. */
	total: number;
	/** Tasks this run writes: the new ones it selected and the unfinished ones of the journal. */
	selected: number;
	/** Tasks an earlier run finished (kept, not written again). */
	alreadyMigrated: number;
	/** New tasks left out. */
	excluded: number;
	/** Why they were left out (a task counts once, under the first reason that applies). */
	excludedBy: { status: number; ids: number; limit: number };
	/** The relations of selected tasks that point to a task that is not on the target (written when that task is migrated). */
	deferred: { parents: number; links: number };
}

/** What `--comments` did: the comments the target gets and the writes saved against one comment each. */
export interface CommentsReport {
	mode: CommentsMode;
	/** Comments written by the tasks to migrate. */
	planned: number;
	saved: number;
}

export interface MigrationMismatch {
	sourceId: string;
	targetId: string;
	field: string;
	expected: string;
	actual: string;
}

export interface MigrationFailure {
	/** The source task being migrated, absent for a failure outside a task. */
	sourceId?: string;
	/** What the run was doing: `create`, `fields`, `links`, `comments`, `status`, `verify`. */
	step: string;
	message: string;
	hint?: string;
}

export interface MigrationSide {
	id: string;
	name: string;
	kind: string;
}

export interface MigrationResult {
	status: MigrationStatus;
	dryRun: boolean;
	from: MigrationSide;
	to: MigrationSide;
	counts: MigrationCounts;
	losses: LossRow[];
	/** Loss kinds present and not allowed: the run does not start while there are any. */
	blocking: LossKind[];
	/** Things worth knowing that lose nothing (references not rewritten, how idempotence is kept...). */
	notes: string[];
	warnings: string[];
	estimate: MigrationEstimate;
	/** Source id -> target id, for every task migrated so far (also the earlier runs'). */
	idMap: Array<{ source: string; target: string }>;
	journal: string;
	verification?: { checked: number; mismatches: MigrationMismatch[] };
	/** `rate-limited`: when the limit lifts. */
	retryAt?: string;
	/** `failed`, `rate-limited`: the command that continues. */
	resumeCommand?: string;
	failure?: MigrationFailure;
	/** The events to deliver (the summary one, and the per-task ones with `emitEvents`); never part of the printed result. */
	events: TaskEvent[];
	/** In-place migration: what the switch of the config did (the engine's part; the entry adds the paths). */
	inPlace?: InPlaceReport;
	/** In place, dry run: the target holds unclaimed tasks; a real run refuses (see `--allow-non-empty-target`). */
	targetNotEmpty?: TargetNotEmpty;
	/** Dry run and blocked plan: a real run would be refused. Scripts test this (the exit code of a dry run stays 0 unless --fail-on-blocked). */
	blocked?: boolean;
	/** What blocks: the loss kinds not allowed, `targetNotEmpty`, `stale-read`. Empty when nothing does. */
	blockers?: string[];
	/** A selection was given: what it kept and what it left out. */
	selection?: SelectionReport;
	/** `--comments digest|none`: what the mode wrote and saved. */
	comments?: CommentsReport;
}

/** What an in-place migration says about the switch of the config (the engine fills the first two, the entry the rest). */
export interface InPlaceReport {
	/** The config of the project now is the draft. */
	switched: boolean;
	/** The persistent id map (`[{from, to}]`, creation order). */
	idMapFile: string;
	/** The draft file as typed, made absolute. */
	draft?: string;
	/** The project's own config file: replaced by the draft at the switch. */
	config?: string;
	/** Where the config it replaced is kept (absent when the project had no config file). */
	backup?: string;
	/** How to go back, in one sentence. */
	rollback?: string;
	/** The read-back differences the person accepted with --accept-differences (also stored in the journal). */
	acceptedDifferences?: MigrationMismatch[];
	/** Top-level keys of the config being replaced that the draft does not have: they are gone after the switch (the backup keeps them). */
	configKeysDropped?: string[];
	/** The draft file changed on disk after it was read: what was migrated and written is the text read at the start. */
	draftChangedOnDisk?: boolean;
	/** Dry run: the storage checks that need no write, as `task storage check` prints them. */
	checks?: CheckLine[];
	/** Dry run: what could not be checked, and why. */
	checksNote?: string;
	/** The config WAS replaced but the journal could not be saved afterwards: run the same command with --resume to finish the bookkeeping (the CLI exits non-zero). */
	bookkeepingPending?: boolean;
}

/** In place: tasks already on the target that nothing of this migration claims (no journal entry, no marker). */
export interface TargetNotEmpty {
	count: number;
	/** The first ids, at most ten. */
	ids: string[];
	hint: string;
}

/** What the run is doing, for the progress lines. */
export interface MigrationProgress {
	stage: 'read' | 'plan' | 'create' | 'links' | 'comments' | 'verify';
	/** Tasks done in this stage, out of `total`. */
	done: number;
	total: number;
	sourceId?: string;
	targetId?: string;
	title?: string;
	/** What was done to this task in this stage. */
	action?: 'created' | 'resumed' | 'skipped' | 'linked' | 'commented' | 'checked';
	/** The number of items written (links, comments), when the stage writes several. */
	items?: number;
}
