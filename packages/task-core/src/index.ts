// Public barrel for @wadeck-app/task-core.
// Exposes the symbols consumed across the package boundary by task-cli.
export { ConfigEditError, SHAREABLE_CONFIG_KEYS, replaceConfigSections } from './config/configSections.js';
export type { ShareableConfig } from './config/configSections.js';
export {
	ACTOR_INPUT_MAX_BYTES,
	ACTOR_FILE_OPERATIONS,
	ACTOR_MAX_DELETE_IDS,
	ACTOR_OPERATIONS,
	ACTOR_PROJECT_NAME_PATTERN,
	ActorMessageError,
	actorPayloadProblem,
	encodeActorMessage,
	parseActorCommand,
} from './distribution/actorMessage.js';
export {
	decodeWireName,
	encodeWireName,
	messageAttachment,
	WIRE_NAME_MAX_BYTES,
} from './distribution/attachmentWire.js';
export type { MessageFile } from './distribution/attachmentWire.js';
export { actorWireFields, decodeActorPayload } from './distribution/actorWire.js';
export type { ActorWireField } from './distribution/actorWire.js';
export type { ActorCommand, ActorOperationName } from './distribution/actorMessage.js';
export {
	DistributedWriteFailedError,
	DistributedWriteRefusedError,
	DistributionUnavailableError,
	WriteBlockedError,
	WriteOutcomeUnknownError,
	WriteSubmittedError,
} from './distribution/distributionErrors.js';
export type { MachineReport } from './distribution/distributionErrors.js';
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
} from './config/TaskConfigLoader.js';
export {
	TaskConfigLoader,
	LEGACY_STORAGE_KEY,
	renameLegacyStorageKey,
	BOARD_COLUMN_SORTS,
	BOARD_GROUP_STYLES,
	BOARD_FINISHED_FOR,
	BOARD_CARD_FIELDS,
	BOARD_CARD_TITLE_LINES,
	statusOutcomeProblem,
	DEFAULT_PRIORITIES,
	DEFAULT_LEASE_MINUTES,
	MAX_LEASE_MINUTES,
} from './config/TaskConfigLoader.js';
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
} from './store/TaskStore.js';
export type { TaskStoreOptions } from './store/TaskStore.js';
// The synchronous TaskStore class is NOT exported: it is the local backend's rules engine, reached through
// createLocalBackend / LocalFileBackend only (architecture.test.ts, NO_TASK_STORE_OUTSIDE_CORE).
export { LINK_TYPES, INVERSE_LINK_NAMES, ACTIVITY_PREVIEW_MAX, activityPreview } from './store/TaskStore.js';
// Project numbering (KEY-n) of a local project: the plan (pure + a read-only reader) and the one-off run, for scripts/number-project-tasks.mjs.
export type { NumberableTask, NumberingRow } from './store/numbering.js';
export { planNumbering } from './store/numbering.js';
export type { ProjectNumberingPlan } from './store/projectNumbering.js';
export { planProjectNumbering, numberProjectTasks, ensureProjectNumbered } from './store/projectNumbering.js';
export type {
	TypeValidationResult,
	TypeValidationError,
	TypeValidationOutcome,
	TypeValidationStrategy,
} from './config/TypeValidationStrategy.js';
export {
	OpenTypeStrategy,
	FixedListTypeStrategy,
	resolveTypeValidationStrategy,
} from './config/TypeValidationStrategy.js';
export { TaskNotFoundError, AmbiguousTaskPrefixError, TaskConflictError } from './errors.js';
export type { CommentAttachment, UploadedAttachment } from './tasks/commentAttachments.js';
export type { TaskAttachment, TaskAttachmentView } from './tasks/taskAttachments.js';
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
} from './tasks/commentAttachments.js';
export type { CommentChange, CommentEdit, TaskComment } from './tasks/taskComments.js';
export {
	COMMENT_AUTHOR_MAX,
	COMMENT_TEXT_MAX,
	CommentNotFoundError,
	InvalidCommentTextError,
	normalizeCommentAuthor,
	normalizeCommentText,
} from './tasks/taskComments.js';
// Priority, assignee and claim (stage 1 of .claude/plans/2026-11-14_priority-assignee-claim.md).
export type {
	ClaimDecision,
	ClaimHolder,
	ClaimOutcome,
	ClaimRequest,
	DecideClaimOptions,
	TaskFieldName,
} from './tasks/taskFields.js';
export type { GoneHolder } from './tasks/taskFields.js';
export type { HolderLiveness, HolderMachine, HolderProbe } from './holder/holderProcess.js';
export {
	localHolderMachine,
	probeHolderProcess,
	processStartToken,
	sameHolderMachine,
} from './holder/holderProcess.js';
export type { AgentSessionDeps, ParentWalk, ProcessInfo, ProcessReader } from './holder/parentProcess.js';
export { MAX_PARENT_HOPS, findAgentSessionPid, findAncestor, osProcessReader } from './holder/parentProcess.js';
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
	carriedHolderProbe,
	decideClaim,
	normalizeAssignee,
	readLegacyClaim,
	isLiveLease,
	assertNoLiveLease,
	LEASE_MS_MAX,
	LEASE_MS_MIN,
	assertLeaseLength,
	normalizeClaimRequest,
	normalizePriority,
} from './tasks/taskFields.js';
export type { LockHolder, WriteLockOptions } from './store/projectLock.js';
export { ProjectWriteLock, WriteLockTimeoutError } from './store/projectLock.js';
export { TaskClosedError } from './tasks/taskClosedError.js';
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
	MigratedCreateInput,
	Page,
	ResolvedTask,
	SearchSupport,
	StampOptions,
	StatusSupport,
	TaskBackend,
	VersionedRecord,
	WriteOptions,
	AddAttachmentsOptions,
	WriteSupport,
	BackendDeleteResult,
	CreateStepName,
	EventPublisher,
	Published,
	SetAssigneeOptions,
	TextChange,
	WrittenRecord,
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
	LOCAL_TRAITS,
	NO_TRAITS,
	LocalFileBackend,
	PartialWriteError,
	PartialCreateError,
	PartialDeleteSetError,
	assertCreateSupported,
	byCaller,
	createWithFields,
	deleteSet,
	textWrite,
	RateLimitedError,
	createLocalBackend,
	StaleRevisionError,
	UnsupportedByBackendError,
	revisionOf,
} from './backend/index.js';
// The idempotency key of a create.
export {
	IDEMPOTENCY_KEY_MAX,
	IDEMPOTENCY_KEY_MIN,
	IDEMPOTENCY_KEY_PATTERN,
	idempotencyKeyProblem,
} from './operations/idempotencyKey.js';
export { pruneForest } from './tasks/pruneForest.js';
export { runOperation } from './operations/runOperation.js';
export { OPERATION_CATALOGUE, OperationInputError, checkOperationInput } from './operations/catalogue.js';
export type {
	FieldSpec,
	OperationInputs,
	OperationName,
	OperationResult,
	OperationSpec,
	ProjectSettings,
} from './operations/catalogue.js';
export type { BackendOperation } from './operations/runOperation.js';
export {
	AssigneeExpectationError,
	NOT_BEFORE_META_KEY,
	REQUESTER_MAX,
	REQUESTER_META_KEY,
	checkAssigneeExpectation,
} from './tasks/taskFields.js';
export {
	InvalidOperationStampError,
	OPERATION_ID_PATTERN,
	checkOperationStamp,
	derivedCommentId,
	derivedTaskId,
	IMPOSED_TARGET_PATTERN,
} from './operations/operationStamp.js';
export type { OperationStamp } from './operations/operationStamp.js';
export {
	ancestorIdsOf,
	assertHasParent,
	assertLinkAllowed,
	assertLinked,
	assertNoParentCycle,
	assertNotOwnParent,
	assertNotSelfLink,
	assertStatusChange,
} from './tasks/taskRules.js';
