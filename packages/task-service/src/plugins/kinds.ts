// The plugin kinds of task and their typed instances (design 3A.3): the one place where the generic host seam (../plugin-host)
// meets task types. Built-in plugins import this file, the seam and task-core types only (architecture rule PLUGINS_IMPORT_SEAM_ONLY).
import { UnsupportedByBackendError } from '@wadeck-app/task-core';
import type {
	CreateTaskInput,
	BackendCapabilities,
	BackendKind,
	BackendTraits,
	TaskBackend,
	VersionedRecord,
} from '@wadeck-app/task-core';
import type { WriteReceipt } from './allowlist-distribute/verdict.js';

import type { ExtensionPointDeclaration, Plugin, PluginInstance, PluginRegistry } from '../plugin-host/index.js';
import type { Delivery, TransportInstance, TransportPlugin } from './remote/transport.js';
import type { MigrationApi, MigrationControlApi } from './migrating/migrationApi.js';

// The failures of the remote storage, for the adapters and use cases (see remote/transport.ts).
export {
	OutcomeUnknownError,
	PeerUnreachableError,
	RemoteFailedError,
	RemoteHopLimitError,
	RemoteSchemaError,
	RemoteEnvelopeError,
	HOP_LIMIT,
} from './remote/transport.js';
export type { Delivery, PeerOpenOptions, TransportContext, TransportPlugin } from './remote/transport.js';

// What the migrating storage offers through the seam (see migrating/migrationApi.ts): the rest of the service imports these from here.
export type {
	AbortOptions,
	AbortOutcome,
	AbortStage,
	Blocker,
	ConfigSwitch,
	FinalizeOutcome,
	FinalizeStage,
	ControlInput,
	LogEntry,
	MigrationApi,
	MigrationControlApi,
	MigrationState,
	MigrationStatus,
	MigrationStatusReport,
	PauseResult,
	PlanLoss,
	ResumeResult,
	StartEstimate,
	StartInput,
	StartPlan,
	StartResult,
	WorkerOptions,
	WorkerResult,
} from './migrating/migrationApi.js';

/** One finding of `task storage check`: the layout of the block is fixed by the command, the plugin only supplies lines. */
export interface CheckLine {
	/** Short label of the fact checked (`data`, `token`, `reachable`...). */
	name: string;
	status: 'ok' | 'warn' | 'error';
	text: string;
	/** What to do, for a `warn` or an `error`. */
	fix?: string;
}

/**
 * Something a read did that the user should know and that is not a failure: data served from the cache because the server could
 * not be asked (`stale`), something of the remote system that has no task equivalent and was left out (`ignored`), or a write done
 * through a declared fill that is only approximate (`emulated`: a human edit on the remote system may overwrite it), or what the
 * delivering layer warns about a write it took (`distribution`).
 */
export interface ReadNotice {
	kind: 'stale' | 'ignored' | 'emulated' | 'config' | 'distribution';
	/** One sentence, ready to print after `warning: `. */
	text: string;
	/** `stale`: when the data served was read from the server. */
	cachedAt?: string;
}

export type { WriteReceipt } from './allowlist-distribute/verdict.js';

/** What the host gives a storage that sends its writes to other machines. */
export interface DistributionHost {
	/** False: hand the write over and do not wait (`--no-wait`). */
	wait: boolean;
	/** Told the id of a write as soon as it was taken: an interrupted wait can be read later. */
	onSubmitted?: (id: string) => void;
	/** Told each warning about a write as it comes, once. Absent: they are kept as notices of the storage. */
	onWarning?: (warning: string) => void;
	/** The hash of the shareable config of the project, sent with every write. */
	configHash(): string;
	/** The task of a finished keyed create, from the idempotency journal of this node. */
	findKeyedTask(key: string): string | undefined;
	/** Throws what the journal of this node would answer to this keyed create (other content, an attempt in doubt). Reads only. */
	checkKeyedCreate(key: string, input: CreateTaskInput): void;
}

/** What a storage plugin builds: the backend of a project plus what `storage show|check` needs to talk about it. */
export interface StorageInstance extends PluginInstance {
	backend: TaskBackend;
	/**
	 * Makes `backend.capabilities` final, for a storage that only learns them from elsewhere (remote). Absent: they are from the start.
	 */
	ready?(): Promise<void>;
	/** Lines about the instance for `storage show` (where the data lives, which server...). */
	describe(): string[];
	/** Probes the backend (reachable, writable, counts...). Never throws for an expected problem: it reports it as an `error` line. */
	check(): Promise<CheckLine[]>;
	/** The notices of the reads since the last call, oldest first (the instance forgets them). Absent: this storage has none. */
	takeNotices?(): ReadNotice[];
	/** The writes applied since the last call, with the machines that will apply them later. */
	takeReceipts?(): WriteReceipt[];
	/** What to warn about now, asked after a command (a stopped queue). Never throws. */
	liveWarnings?(): Promise<CheckLine[]>;
	/**
	 * A storage that moves tasks between two others offers the start of a migration and its background worker (see
	 * plugins/migrating/migrationApi.ts). Absent for every other storage.
	 */
	migration?: MigrationApi;
}

/** The fills (design 2A) as declared in the project config: capability -> technique, with its own fidelity when it has one. */
export type DeclaredFills = Record<string, { use: string; fidelity: 'strict' | 'degrade' }>;

/** One status of the project's merged config, as a storage that maps them onto a remote system needs it. */
export interface ProjectStatus {
	name: string;
	terminal: boolean;
	/** The status of a new task. */
	default: boolean;
	/** How a terminal status ended; absent on a non-terminal one. */
	outcome: 'positive' | 'negative' | undefined;
}

/** What the project's config says that a storage has to agree with: checked at load, before any request. */
export interface ProjectFacts {
	statuses: ProjectStatus[];
	/** The valid task types; empty = any. */
	types: string[];
	/** The valid priorities, highest first. Absent (a hand-built fact list): any priority is accepted. */
	priorities?: string[];
}

/**
 * A storage a meta-plugin holds (an option of the plugin that is a full `storage` block), as the host resolved and validated it at
 * load: what the meta-plugin may know about it without importing it. Everything comes from the sub-storage's own plugin hooks.
 */
export interface SubStorageView {
	/** The option that holds the block (`storage.options.<slot>`). */
	slot: string;
	/** As written in the block. */
	type: string;
	ref: string;
	kind: BackendKind;
	/** True when the real capabilities are only known once the instance is opened: `capabilities` is then only the most it can be. */
	capabilitiesFromInstance?: true;
	/** What the sub-storage can do once its own declared fills are taken into account. */
	capabilities: BackendCapabilities;
	/** What it keeps and its limits; a plugin that declares none keeps nothing (NO_TRAITS). */
	traits(project: ProjectFacts): BackendTraits;
	/** Where its tasks live (`locationOf`), when it says. */
	location: string | undefined;
}

/** The sub-storages of a meta-plugin by slot name. Absent for a plugin without `storageSlots`. */
export type SubStorageViews = Readonly<Record<string, SubStorageView>>;

/** What `openStorage` may ask beyond the slot. */
export interface OpenStorageOptions {
	/**
	 * A folder under the data folder of the project where the sub-storage keeps what it stores locally (task files, index, caches). Absent:
	 * the project's own data folder, so the sub-storage IS the project's current storage. Two sub-storages of one project must not share it.
	 */
	dataSubdir?: string;
}

export interface StorageContext {
	/** The projects an operation already went through to reach this one (`remote`, hop limit). Absent: opened directly. */
	route?: readonly string[];
	/** The marker of the envelope the operation arrived in. Absent: opened directly, so what is asked here is a `command`. */
	delivery?: Delivery;
	/** For a storage that sends its writes elsewhere (`submitsWrites`). */
	distribution?: DistributionHost;
	/** The transport of `options.transport`, created at the first call and released with the instance. Only with `usesTransport`. */
	openTransport?: () => Promise<TransportInstance>;
	/** The project's own config file: where the storage is written, named in error messages. */
	source: string;
	/** The statuses (config order) and types of the project. */
	statuses: ProjectStatus[];
	types: string[];
	/** The priorities of the project, highest first (the merged config). A local backend refuses any other priority; absent = any text. */
	priorities?: readonly string[];
	/** `key` is the registry project key: a LOCAL backend then keeps the project numbered (`KEY-n`), whenever the key was set. */
	project: { id?: string; name: string; path?: string; key?: string };
	/** The folder of the task files and the data folder of the project (local backends only; others ignore them). */
	tasksDir: string;
	dataDir: string;
	/** Atomic writer of the task files. */
	writeFile: (file: string, content: string) => void;
	env: NodeJS.ProcessEnv;
	fidelity: 'strict' | 'degrade';
	fills: DeclaredFills;
	/** Appends a line to the task log (`task cli logs`). Never throws. Request lines are logged only when `TASK_DEBUG=1`. */
	log: (level: 'info' | 'warn' | 'error', message: string) => void;
	/**
	 * Every read must come from the system itself, never from a cache the plugin keeps (a migration copies what the source holds NOW).
	 * Absent: the plugin's own cache policy applies.
	 */
	freshReads?: boolean;
	/**
	 * Keep every response cache in memory: nothing is created or written under the data folder (a dry run writes nothing at all).
	 * Absent: the plugin keeps its cache where it always does.
	 */
	memoryCache?: boolean;
	/**
	 * Opens the storage written in the option `slot` of this storage (a meta-plugin declares its `storageSlots`; the host resolved and
	 * validated each block at load with the same rules as a project `storage` section, and disposes what it opens when this instance is
	 * disposed). The same instance is returned for the same slot and folder. Absent when the plugin has no `storageSlots`.
	 */
	openStorage?: (slot: string, options?: OpenStorageOptions) => Promise<StorageInstance>;
	/** The resolved views of the storages in `storageSlots` (what `capabilitiesFor` and the other hooks were given). Absent without slots. */
	subStorages?: SubStorageViews;
	/**
	 * The per-task copy of `task migrate` (mapping, loss ledger, creation that carries its fields, read-back comparison) between two
	 * backends this storage holds, so a storage that moves tasks never forks that code. `from` and `to` name two of the storage's
	 * slots (the host knows their traits) and the two backends it opened. Absent when the storage has no `storageSlots`.
	 */
	copyTasks?: (from: CopySide, to: CopySide) => TaskCopier;
}

/** One side of a copy: the slot it was opened from and its backend. */
export interface CopySide {
	slot: string;
	backend: TaskBackend;
}

/** One thing the target cannot represent about a task (a row of the loss table of `task migrate`, for one task). */
export interface TaskCopyLoss {
	/** The kind of loss, by the name `--allow-loss` takes (`labels`, `comments`, `lease`, `hierarchy:depth`...). */
	kind: string;
	text: string;
	fix: string;
	/** True when the kinds the caller accepted cover it. */
	allowed: boolean;
}

export interface TaskCopyInput {
	/** The task as the side it is copied FROM holds it (its ids). */
	record: VersionedRecord;
	/** The ids of every task of the side it is copied from (a link to anything else is dangling). */
	sourceIds: ReadonlySet<string>;
	/** The id on the side it is copied TO of a task of the side it is copied from, when it has a copy there. */
	targetIdOf: (sourceId: string) => string | undefined;
	/** Loss kinds, groups or `all` the person accepted. */
	acceptedLosses: readonly string[];
	/** Where the task sits in the tree on the side it comes from: its level (a root is 1) and how many children its parent has. */
	hierarchy?: { depth: number; siblings: number };
	/** Metadata every copy carries besides the task's own, written in this order (the identity block; a partial block is recoverable). */
	identity?: ReadonlyArray<readonly [string, string]>;
}

export interface TaskCopyAssessment {
	losses: TaskCopyLoss[];
	/** The losses nobody accepted: the copy must not start while there are any. */
	blocking: TaskCopyLoss[];
}

export interface TaskCopyResult {
	/** The id of the copy on the side it was copied to. */
	id: string;
	/** The copy as it is now. */
	record: VersionedRecord;
	created: boolean;
	losses: TaskCopyLoss[];
	/** Relations whose other end has no copy yet: written when it has one (the copy is complete only without them). */
	unresolved: Array<{ relation: 'parent' | 'blockedBy' | 'duplicateOf' | 'causedBy'; sourceId: string }>;
}

/** What `copyTasks` gives: the copy of one task, idempotent (a second call only writes what still differs). */
export interface TaskCopier {
	/** What the copy would lose; writes nothing. */
	assess(input: TaskCopyInput): TaskCopyAssessment;
	/**
	 * Creates the copy (when `existingId` is absent) and brings it equal to the task: fields, parent, links and comments. A relation to a
	 * task that has no copy yet is left out and reported in `unresolved`. Throws when a loss is not accepted, before any write.
	 */
	copy(input: TaskCopyInput & { existingId?: string }): Promise<TaskCopyResult>;
	/** Reads the copy again and compares it with what the task should be: the differences, one sentence each (empty = equal). */
	verify(input: TaskCopyInput & { id: string }): Promise<string[]>;
}

/**
 * A storage plugin creates the backend of a project. `backendKind` and `capabilities` are declared by the plugin itself (so the
 * context can offer them before the lazy `create`); the instance's backend must report the same values.
 */
export interface StoragePlugin extends Plugin<'storage', StorageInstance, StorageContext> {
	readonly backendKind: BackendKind;
	readonly capabilities: BackendCapabilities;
	/**
	 * The capabilities once the project's declared fills are taken into account (a fill enables what the backend cannot do natively),
	 * and the validated options. Absent: the static ones. `storage show` prints
	 * the answer for NO fill (the options still apply) with the declared fills as `emulated`.
	 */
	capabilitiesFor?(
		fills: DeclaredFills,
		options: Record<string, unknown>,
		subStorages?: SubStorageViews
	): BackendCapabilities;
	/**
	 * A meta-plugin: the names of its options that are full `storage` blocks (`current`, `new`). The host checks each present one like a
	 * project's own `storage` section (same schema, same secret rules, errors naming the dotted key under `storage.options.<slot>`),
	 * refuses a block that is itself a meta-plugin (no nesting in v1), and hands the resolved views to the hooks below. The plugin
	 * never imports another plugin: it opens a sub-storage through `StorageContext.openStorage`.
	 */
	readonly storageSlots?: readonly string[];
	/**
	 * Writes are handed to other machines and applied by their actor: the caller publishes no event, keyed creates are deduped
	 * there, and `task migrate` refuses such a side.
	 */
	readonly submitsWrites?: boolean;
	/**
	 * The option `transport` is a `{ type, options }` block of the `transport` point: the host resolves and validates it at load and
	 * opens it through `StorageContext.openTransport`.
	 */
	readonly usesTransport?: boolean;
	/** The reference of the project of THIS machine that holds the tasks, for a storage that holds none itself (`task migrate`). */
	holderPeer?(options: Record<string, unknown>): string | undefined;
	/**
	 * A storage that moves tasks between two others: the commands on a migration that need no side opened (status, pause, resume, log).
	 * Absent for every other storage.
	 */
	readonly migrationControl?: MigrationControlApi;
	/**
	 * Checks what the sub-storages together cannot do (a pair that cannot be combined), always, whether or not the project facts are
	 * known: the same single-sentence shape as `validate` (a problem about one slot starts with its key and ": ").
	 */
	validateSubStorages?(options: Record<string, unknown>, subStorages: SubStorageViews): string | undefined;
	/** Capability -> the fill techniques this plugin implements (empty: everything is native, no fill applies). */
	readonly fillTechniques: Readonly<Record<string, readonly string[]>>;
	/**
	 * What is only partly true of a declared capability, in one sentence each (`storage show` prints the row as `partial`):
	 * keys are capability names or `linkTypes.<type>`.
	 */
	readonly capabilityNotes?: Readonly<Record<string, string>>;
	/**
	 * Checks the options against the project (every status mapped, every type representable) at load, like `validate` does for the
	 * options alone: the same single-sentence shape, a problem about one option starting with its dotted key and ": ".
	 */
	validateForProject?(
		options: Record<string, unknown>,
		project: ProjectFacts,
		subStorages?: SubStorageViews
	): string | undefined;
	/**
	 * What the backend keeps and where its limits are (`task migrate` reads it to build the loss table before it writes). Called with
	 * options that passed `validate`. Absent: the plugin promises nothing (the migration then assumes the backend keeps nothing).
	 */
	traitsFor?(
		options: Record<string, unknown>,
		fills: DeclaredFills,
		project: ProjectFacts,
		subStorages?: SubStorageViews
	): BackendTraits;
	/**
	 * Where the tasks live, as a string two projects share only when they share the storage (the repository of a forge). `task migrate`
	 * refuses a migration whose two sides have the same location. Absent: the storage is private to the project (the data folder).
	 */
	locationOf?(options: Record<string, unknown>, subStorages?: SubStorageViews): string | undefined;
}

/** What an ordering plugin compares: the facts a list summary carries, with the priority already resolved to the effective one. */
export interface OrderingRow {
	id: string;
	status: string;
	/** ISO instant. */
	createdAt: string;
	/** The EFFECTIVE priority: the stored one, else the project default. */
	priority: string;
	assignee?: string;
}

/** What the project says that an ordering needs. */
export interface OrderingFacts {
	/** The valid priorities, highest first: the index of a priority is its rank (lower = more urgent). */
	priorities: readonly string[];
}

/** What an ordering plugin builds (stage 2 of priority/assignee/claim): a total order over list rows. */
export interface OrderingInstance extends PluginInstance {
	/** Negative when `a` comes first, positive when `b` does, 0 only for the same row. Pure, no I/O. */
	compare(a: OrderingRow, b: OrderingRow, facts: OrderingFacts): number;
}

/** Nothing is handed to an ordering plugin at creation (reserved for options). */
export type OrderingContext = Record<string, never>;

export type OrderingPlugin = Plugin<'ordering', OrderingInstance, OrderingContext>;

/** The kinds of plugin a task host knows. A new kind needs its instance interface here and a slot in the config schema. */
export type TaskPluginKinds = {
	storage: StoragePlugin;
	ordering: OrderingPlugin;
	transport: TransportPlugin;
};

/** The default of a project without a storage section (or without `type`). */
export const DEFAULT_STORAGE_TYPE = 'local';

/** The ordering taken when none is named. */
export const DEFAULT_ORDERING_TYPE = 'priority-then-oldest';

/** The points the core declares; a plugin declares its own in its folder. */
export const CORE_POINTS: ReadonlyArray<ExtensionPointDeclaration<keyof TaskPluginKinds>> = [
	{ id: 'storage', need: 'required', default: DEFAULT_STORAGE_TYPE, declaredBy: 'core' },
	{ id: 'ordering', need: 'required', default: DEFAULT_ORDERING_TYPE, declaredBy: 'core' },
];

export type TaskPluginRegistry = PluginRegistry<TaskPluginKinds>;

/** A plugin that is registered but whose implementation arrives in a later stage: opening it fails loudly, never silently. */
export class PluginNotImplementedError extends Error {
	constructor(
		readonly ref: string,
		readonly stage: string,
		readonly hint: string
	) {
		super(`plugin "${ref}" is registered but not implemented in this version (it arrives in ${stage})`);
		this.name = 'PluginNotImplementedError';
	}
}

/** The operations of the port that carry priority, assignee and claim (capabilities `priority`, `assignee`, `claim`). */
export type TaskFieldOperation =
	'setPriority' | 'clearPriority' | 'setAssignee' | 'clearAssignee' | 'claim' | 'release';

const FIELD_OPERATIONS: Record<TaskFieldOperation, { capability: 'priority' | 'assignee' | 'claim'; text: string }> = {
	setPriority: { capability: 'priority', text: 'setting a priority' },
	clearPriority: { capability: 'priority', text: 'clearing a priority' },
	setAssignee: { capability: 'assignee', text: 'setting an assignee' },
	clearAssignee: { capability: 'assignee', text: 'clearing an assignee' },
	claim: { capability: 'claim', text: 'claiming a task' },
	release: { capability: 'claim', text: 'releasing a task' },
};

/**
 * The answer of a backend that does not carry priority, assignee and claim yet (every storage but `local`): a rejected promise
 * with an UnsupportedByBackendError that says so and what to do. The caller returns it from the operation.
 */
export function refuseTaskField(kind: BackendKind, operation: TaskFieldOperation): Promise<never> {
	const { capability, text } = FIELD_OPERATIONS[operation];
	return Promise.reject(
		new UnsupportedByBackendError(
			kind,
			text,
			capability,
			`Priority, assignee and claim are not available on the ${kind} storage yet. Use a project with the local storage (no storage section in its config.yml) to use them.`
		)
	);
}
