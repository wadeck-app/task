// Public barrel for @wadeck-app/task-core.
// Exposes the symbols consumed across the package boundary by task-cli.
export type {
	TaskStatusEntry,
	TaskGlobalConfig,
	TaskProjectConfig,
	BoardColumnConfig,
	BoardColumnSort,
	BoardGroupStyle,
	BoardFinishedFor,
	BoardCardConfig,
	BoardCardField,
	BoardCardFieldConfig,
	BoardConfig,
	TaskResolvedConfig,
	StatusOutcome,
} from './TaskConfigLoader.js';
export {
	TaskConfigLoader,
	BOARD_COLUMN_SORTS,
	BOARD_GROUP_STYLES,
	BOARD_FINISHED_FOR,
	BOARD_CARD_FIELDS,
	BOARD_CARD_TITLE_LINES,
	statusOutcomeProblem,
	DEFAULT_PRIORITIES,
	DEFAULT_LEASE_MINUTES,
	MAX_LEASE_MINUTES,
} from './TaskConfigLoader.js';
export type {
	TaskStatus,
	TaskSummary,
	TaskRecord,
	ActivityEntry,
	ActivityKind,
	TaskTreeNode,
	LinkType,
	InverseLinkName,
	TaskLink,
	TaskLinks,
} from './TaskStore.js';
export type { TaskStoreOptions } from './TaskStore.js';
// The synchronous TaskStore class is NOT exported: it is the local backend's rules engine, reached through
// createLocalBackend / LocalFileBackend only (architecture.test.ts, NO_TASK_STORE_OUTSIDE_CORE).
export { LINK_TYPES, INVERSE_LINK_NAMES, ACTIVITY_PREVIEW_MAX, activityPreview } from './TaskStore.js';
// Project numbering (KEY-n) of a local project: the plan (pure + a read-only reader) and the one-off run, for scripts/number-project-tasks.mjs.
export type { NumberableTask, NumberingRow } from './numbering.js';
export { planNumbering } from './numbering.js';
export type { ProjectNumberingPlan } from './projectNumbering.js';
export { planProjectNumbering, numberProjectTasks, ensureProjectNumbered } from './projectNumbering.js';
export type {
	TypeValidationResult,
	TypeValidationError,
	TypeValidationOutcome,
	TypeValidationStrategy,
} from './TypeValidationStrategy.js';
export { OpenTypeStrategy, FixedListTypeStrategy, resolveTypeValidationStrategy } from './TypeValidationStrategy.js';
export { TaskNotFoundError, AmbiguousTaskPrefixError, TaskConflictError } from './errors.js';
export type { CommentAttachment, UploadedAttachment } from './commentAttachments.js';
export type { TaskAttachment, TaskAttachmentView } from './taskAttachments.js';
export {
	ATTACHMENT_EXTENSIONS_TEXT,
	ATTACHMENT_MAX_BYTES,
	ATTACHMENT_MAX_COUNT,
	ATTACHMENT_MIME_BY_EXTENSION,
	PLACEHOLDER_ATTACHMENT_URL,
	altOf,
	checkAttachments,
	composeCommentBody,
	imageMimeOf,
} from './commentAttachments.js';
export type { CommentChange, CommentEdit, TaskComment } from './taskComments.js';
export {
	COMMENT_AUTHOR_MAX,
	COMMENT_TEXT_MAX,
	CommentNotFoundError,
	InvalidCommentTextError,
	normalizeCommentText,
} from './taskComments.js';
// Priority, assignee and claim (stage 1 of .claude/plans/2026-11-14_priority-assignee-claim.md).
export type {
	ClaimDecision,
	ClaimHolder,
	ClaimOutcome,
	ClaimRequest,
	DecideClaimOptions,
	TaskFieldName,
} from './taskFields.js';
export type { HolderLiveness, HolderMachine, HolderProbe } from './holderProcess.js';
export { localHolderMachine, probeHolderProcess, processStartToken, sameHolderMachine } from './holderProcess.js';
export type { AgentSessionDeps, ParentWalk, ProcessInfo, ProcessReader } from './parentProcess.js';
export { MAX_PARENT_HOPS, findAgentSessionPid, findAncestor, osProcessReader } from './parentProcess.js';
export {
	HOLDER_PID_MAX,
	HOLDER_TEXT_MAX,
	normalizeHolder,
	ASSIGNEE_MAX,
	InvalidTaskFieldError,
	PRIORITY_MAX,
	TaskClaimedError,
	TaskNotClaimedError,
	TaskReleaseRefusedError,
	UnknownPriorityError,
	decideClaim,
	normalizeAssignee,
	LEASE_MS_MAX,
	LEASE_MS_MIN,
	assertLeaseLength,
	normalizeClaimRequest,
	normalizePriority,
} from './taskFields.js';
export type { LockHolder, WriteLockOptions } from './projectLock.js';
export { ProjectWriteLock, WriteLockTimeoutError } from './projectLock.js';
export { TaskClosedError } from './taskClosedError.js';
export { formatDuration } from './formatDuration.js';
// The async port (stage 0 of the storage-strategies design): every caller reads and writes tasks through it.
export type {
	ActivitySupport,
	AddCommentOptions,
	BackendCapabilities,
	BackendClaimInput,
	BackendClaimResult,
	BackendReleaseResult,
	ReleaseOptions,
	BackendCommentChange,
	BackendCommentEdit,
	BackendTraits,
	MigrationCostModelResult,
	MigrationTaskFacts,
	LabelSyncEntry,
	LabelSyncReport,
	BackendKind,
	ConcurrencySupport,
	CreateTaskInput,
	DeleteSupport,
	EventSupport,
	HierarchySupport,
	HistorySupport,
	IdSupport,
	LabelCount,
	ListQuery,
	KeyedCreateResult,
	MigratedCreateInput,
	Page,
	ResolvedTask,
	SearchSupport,
	StatusSupport,
	TaskBackend,
	VersionedRecord,
	WriteOptions,
	WriteSupport,
} from './backend/index.js';
export {
	BACKEND_CAPABILITY_NAMES,
	BACKEND_KINDS,
	BackendAuthError,
	BackendDataError,
	BackendLimitError,
	BackendRejectedError,
	BackendTimeoutError,
	BackendUnreachableError,
	LOCAL_CAPABILITIES,
	REMOTE_CAPABILITIES,
	LOCAL_TRAITS,
	NO_TRAITS,
	LocalFileBackend,
	MachineUnreachableError,
	PartialWriteError,
	RateLimitedError,
	RemoteIncompatibleError,
	RemoteProjectMismatchError,
	RemoteTimeoutError,
	RemoteUnauthorizedError,
	RemoteUnreachableError,
	createLocalBackend,
	StaleRevisionError,
	UnsupportedByBackendError,
	revisionOf,
} from './backend/index.js';
// The wire protocol of `task serve` and the remote strategy (stage 4): route table and typed errors on the wire.
export {
	API_PREFIX,
	DEFAULT_MAX_HOPS,
	EVENTS_HEADER,
	EVENTS_SUPPRESS,
	HOPS_HEADER,
	HOP_LIMIT_HINT,
	PORT_OPERATIONS,
	PROTOCOL_HEADER,
	PROTOCOL_MAX,
	PROTOCOL_MIN,
	PROTOCOL_VERSION,
	ProtocolPathError,
	ROUTES,
	WireProtocolError,
	buildRequest,
	checkMaxHops,
	currentHops,
	decodeWireError,
	encodeWireError,
	hopLimitMessage,
	matchRoute,
	nextHops,
	requestVersion,
	routeFor,
	runAtHops,
} from './remote/index.js';
export type {
	DecodeContext,
	EncodeOptions,
	EventsOutcome,
	HttpMethod,
	PortOperation,
	ProtocolFailureType,
	ProtocolOperation,
	RouteMatch,
	RouteSpec,
	ServerInfo,
	WireErrorBody,
	WireErrorType,
	WriteEnvelope,
} from './remote/index.js';

// The idempotency key of a create (CLI, server and remote client share one definition).
export {
	IDEMPOTENCY_KEY_MAX,
	IDEMPOTENCY_KEY_MIN,
	IDEMPOTENCY_KEY_PATTERN,
	idempotencyKeyProblem,
} from './idempotencyKey.js';
