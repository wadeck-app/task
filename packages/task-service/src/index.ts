// Public barrel for @wadeck-app/task-service.
// Use-case layer shared by task-cli and the task app-module: no console, no process.exit, no argv.
export type { TaskServiceContext } from './context/context.js';
export type { OpenTaskContextInput } from './context/openContext.js';
export { openResolvedProject, openTaskContext } from './context/openContext.js';
export {
	TaskServiceError,
	InvalidStatusError,
	InvalidListQueryError,
	NextTaskContentionError,
	InvalidLinkTypeError,
	InvalidTaskTypeError,
	InvalidTaskTextError,
	InvalidDeleteFilterError,
	AmbiguousDeletePrefixError,
	PartialDeleteError,
	DanglingLinkError,
	DanglingParentError,
	NoReadableProjectsError,
	TasksNotNumberedError,
} from './errors.js';
export type { ProjectFailure } from './errors.js';
export type { ErrorDescription, ErrorKind } from './describeError.js';
export { describeError, isRemoteFailure } from './describeError.js';
export { syncLabels } from './tasks/settings/syncLabels.js';
export type {
	TaskProjectEnv,
	TaskEvent,
	TaskPriorityChangedEvent,
	TaskAssigneeChangedEvent,
	AssigneeChangeOutcome,
	EventSink,
	EventDelivery,
	UndeliveredEvent,
	UndeliveredStatus,
	DeliveryOutcome,
} from './events/events.js';
export { deliverEvents } from './events/events.js';
export type {
	EventPublisher,
	PublishOutcome,
	PublisherHooks,
	QueueEventSink,
	QueueEventSinkOptions,
	RegisterEventsOutcome,
} from './events/queueEventSink.js';
export { createQueueEventSink } from './events/queueEventSink.js';
export type { QueueEventDeclaration } from './events/queueEventDeclarations.js';
export { queueEventDeclarations, queueEventDeclarationsHash } from './events/queueEventDeclarations.js';
export type { DeclareEventsOutcome } from './events/declareTaskEvents.js';
export { appendTaskLog } from './tasks/shared/taskLog.js';
export type { CreateTaskInput, CreateTaskOptions, CreateTaskResult } from './tasks/write/createTask.js';
export {
	CreatedTaskIncompleteError,
	createTask,
	normalizeRequester,
	REQUESTER_MAX,
	REQUESTER_META_KEY,
} from './tasks/write/createTask.js';
export {
	IdempotencyJournalError,
	IdempotencyKeyReuseError,
	IdempotencyUncertainError,
	InvalidIdempotencyKeyError,
} from './idempotency/idempotencyErrors.js';
export { IdempotencyJournal } from './idempotency/idempotencyJournal.js';
export { createWithJournal } from './idempotency/idempotentCreate.js';
export type { ListTasksInput, ListedTask } from './tasks/read/listTasks.js';
export {
	listTasks,
	listForest,
	createStatusFilter,
	createLabelFilter,
	withLabels,
	DEFAULT_ORDER,
	LIST_LIMIT_MAX,
} from './tasks/read/listTasks.js';
export type { LabelledSummary } from './tasks/read/listTasks.js';
export type { ActionableInput, ActionableTask } from './tasks/read/actionableTasks.js';
export { listActionable, WAITING_LABEL } from './tasks/read/actionableTasks.js';
export type { NextTaskInput, NextTaskResult } from './tasks/assignment/nextTask.js';
export { nextTask, NEXT_MAX_ATTEMPTS } from './tasks/assignment/nextTask.js';
export { withFreshReads } from './tasks/read/freshReads.js';
export type { Keyed } from './tasks/shared/taskKey.js';
export { withTaskKey, withTaskKeyTree, taskKeyOnly, taskLabel } from './tasks/shared/taskKey.js';
export { storedKindOf, taskKeyOf, taskNumberOf } from './context/keyResolution.js';
export type { ShowTaskInput, TaskHistory, TaskWithRelations } from './tasks/read/showTask.js';
export { showTask, showTaskWithRelations, getTaskHistory } from './tasks/read/showTask.js';
export type { ActivityRow, ActivityRowKind, ActivityTone, TaskActivity } from './tasks/read/taskActivity.js';
export { describeTaskActivity, getTaskActivity } from './tasks/read/taskActivity.js';
export type { SetStatusInput, SetStatusResult } from './tasks/write/setStatus.js';
export { setStatus } from './tasks/write/setStatus.js';
export type { DanglingLink, LinkTasksInput, LinkTasksResult, TaskLinksReport } from './tasks/relations/links.js';
export { ALL_LINK_NAMES, linkTasks, unlinkTasks, getTaskLinks, readTaskLinks } from './tasks/relations/links.js';
export type { TaskChangeResult } from './tasks/write/taskFields.js';
export { setType, addLabel, removeLabel, setMeta, unsetMeta, unsetType } from './tasks/write/taskFields.js';
export { NOT_BEFORE_META_KEY, normalizeNotBefore } from './tasks/shared/notBefore.js';
export type { TaskCommentResult, TaskComments } from './tasks/write/comments.js';
export { addComment, editComment, listComments, removeComment } from './tasks/write/comments.js';
export {
	AttachmentNotFoundError,
	readAttachment,
	attachFiles,
	attachmentViews,
	checkTaskAttachments,
	requireTaskAttachments,
} from './tasks/write/taskAttachments.js';
export type { SetTaskTextInput } from './tasks/write/setTaskText.js';
export { setTaskText } from './tasks/write/setTaskText.js';
// Priority, assignee and claim (stage 1 of .claude/plans/2026-11-14_priority-assignee-claim.md).
export { setTaskPriority, clearTaskPriority, checkPriorityForCreate } from './tasks/assignment/taskPriority.js';
export { setTaskAssignee, clearTaskAssignee } from './tasks/assignment/taskAssignee.js';
export type { ClaimTaskInput, ClaimTaskResult, ClaimedTask, ReleaseTaskResult } from './tasks/assignment/taskClaim.js';
export { claimTask, releaseTask } from './tasks/assignment/taskClaim.js';
export { TaskClosedError } from './tasks/assignment/taskClosedError.js';
export type { SplitText } from './tasks/shared/taskText.js';
export {
	HEADLINE_MAX_LENGTH,
	bodyAddsInfo,
	headlineOf,
	splitHeadline,
	taskDescription,
	withDescription,
} from './tasks/shared/taskText.js';
export type { SearchTasksInput, TaskSearchHit } from './tasks/read/searchTasks.js';
export { SEARCH_DEFAULT_LIMIT, SEARCH_MAX_LIMIT, searchTasks } from './tasks/read/searchTasks.js';
export type { LabelCount } from './tasks/read/listLabels.js';
export { listLabels } from './tasks/read/listLabels.js';
export { setParent, removeParent, listChildren, listAncestors, getFullTree } from './tasks/relations/hierarchy.js';
export type {
	DeleteFilterField,
	DeleteSelector,
	PlanDeleteInput,
	DeletePlan,
	ExecuteDeleteResult,
} from './tasks/write/deleteTasks.js';
export { planDelete, executeDelete } from './tasks/write/deleteTasks.js';
export type { DeleteSelection, DeleteSelectionProblem } from './tasks/write/deleteSelection.js';
export { selectDeleteTargets, describeDeleteEffects } from './tasks/write/deleteSelection.js';
export type { StatusInfo } from './projects/listStatuses.js';
export { listStatuses } from './projects/listStatuses.js';
export { listTypes, addType, removeType } from './tasks/settings/taskTypes.js';
export {
	BoardConfigError,
	BOARD_COLUMN_NAME_MAX,
	clearBoardColumns,
	saveBoardColumns,
	saveBoardCard,
	clearBoardCard,
	unmappedStatuses,
	validateBoard,
} from './projects/boardConfig.js';
export { getTaskConfigDir, getTaskLogDir } from './projects/configDir.js';
export type { ProjectHealth } from './projects/projectsHealth.js';
export type { InspectedProject } from './projects/projectsHealth.js';
export { describeProblem, inspectKnownProjects, messageWithHint } from './projects/projectsHealth.js';
export type {
	ProjectOverview,
	ProjectsSummary,
	ProjectTask,
	ReadableProject,
	ListTasksAcrossProjectsInput,
	TasksAcrossProjects,
} from './projects/projectsOverview.js';
export { summarizeProject, summarizeProjects, listTasksAcrossProjects } from './projects/projectsOverview.js';
export type {
	ProjectSource,
	ResolveProjectFromArgsInput,
	ResolveProjectInput,
	ResolvedProject,
} from './projects/resolveProject.js';
export {
	readProjectOption,
	resolveProject,
	resolveProjectFromArgs,
	resolveProjectReference,
} from './projects/resolveProject.js';
export type { ProjectOption } from '@wadeck-app/project-sdk';
export type {
	KnownProject,
	KnownProjects,
	ListKnownProjectsOptions,
	ProjectPriorityLevel,
	Rankable,
} from './projects/knownProjects.js';
export { compareByImportance, listKnownProjects } from './projects/knownProjects.js';
export type { TaskStorage } from './projects/storage.js';
export { ownConfigFile, tasksDirOf } from './projects/storage.js';
export type { Blocker, BlockerSummary, ChildrenSummary } from './tasks/read/taskProgress.js';
export { describeBlockers, summarizeChildren } from './tasks/read/taskProgress.js';
export type { StorageCheck } from './storage/storageCheck.js';
export { checkStorage } from './storage/storageCheck.js';
export type { CapabilityRow, FillRow, StorageReport, StorageTarget, TokenRow } from './storage/storageReport.js';
export { showStorage } from './storage/storageReport.js';
export type { CheckLine, ReadNotice } from './plugins/kinds.js';
export { StorageConfigError } from './storage/storageConfig.js';
export type { ConfigWarningHandler } from './projects/storageKey.js';
export { setConfigWarningHandler } from './projects/storageKey.js';
export { renderGuideText as renderGithubTokenGuide } from './plugins/githubTokenGuide.js';
export { RemovedConfigKeyError, HOOKS_REMOVED_HINT } from './projects/removedConfigKey.js';
// task migrate (design 1.8): the engine over any two backends, and the entry over two registered projects.
export type { MigrateProjectsInput } from './migrate/run/migrateProjects.js';
export { migrateProjects } from './migrate/run/migrateProjects.js';
export type { MigrateInPlaceInput } from './migrate/run/migrateInPlace.js';
export { BACKUP_SUFFIX as IN_PLACE_BACKUP_SUFFIX, migrateInPlace } from './migrate/run/migrateInPlace.js';
export type {
	CommentsMode,
	CommentsReport,
	LossKind,
	LossRow,
	InPlaceReport,
	MigrationCounts,
	MigrationEstimate,
	MigrationFailure,
	MigrationMismatch,
	MigrationOptions,
	MigrationProgress,
	MigrationResult,
	MigrationSelection,
	MigrationSide,
	MigrationStatus,
	SelectionReport,
} from './migrate/migrateTypes.js';
export { COMMENTS_MODES, DEFAULT_MIGRATION_OPTIONS, LOSS_GROUPS, LOSS_KINDS } from './migrate/migrateTypes.js';
export { MigrationRefusedError, MigrationStateError } from './migrate/migrateErrors.js';

// task storage migrate: the background move of the tasks of a migrating project (phase P3 of the migrating wrapper).
export { openMigration, openMigrationControl } from './migrate/background/migrationService.js';
export type { AbortInput, AbortResult, FinalizeResult, MigrationEndInput } from './migrate/background/migrationEnd.js';
export { ABORT_BACKUP_SUFFIX, abortProjectMigration, finalizeProjectMigration } from './migrate/background/migrationEnd.js';
export type {
	AbortOutcome,
	Blocker as MigrationBlocker,
	FinalizeOutcome,
	ControlInput,
	LogEntry,
	MigrationApi,
	MigrationControlApi,
	MigrationState as BackgroundMigrationState,
	MigrationStatus as BackgroundMigrationStatus,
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
} from './plugins/kinds.js';
export { launchWorker, windowsLaunchScript } from './migrate/background/workerLaunch.js';
export type { LaunchDeps, LaunchSpec, SpawnOptions, SpawnedProcess } from './migrate/background/workerLaunch.js';

// The actor (storage plugins design, "Actor"): one delivered operation applied on the project's storage, for the actor adapter.
export type { ActorOperationName, ParsedActorInput } from './actor/actorInput.js';
export { ActorRefusedError, ActorUnavailableError, ACTOR_INPUT_MAX_BYTES, parseActorInput } from './actor/actorInput.js';
export { readDeliveredFiles } from './actor/actorFiles.js';
export type { DeliveredFile } from './actor/actorFiles.js';
export type { ApplyOutcome, RecordedReads } from './actor/applyOperation.js';
export { applyActorOperation } from './actor/applyOperation.js';
export type { ActorProjectLookup } from './actor/actorProject.js';
export { findActorProject, openWrappedStorage, requireImposedStamps, tokenVariablesOf } from './actor/actorProject.js';
export type { ActorFailure } from './actor/actorFailure.js';
export { classifyActorFailure } from './actor/actorFailure.js';

// The `allowlist-distribute` storage: what an adapter needs around it.
export { syncConfig } from './tasks/settings/syncConfig.js';
export { storageWarnings } from './storage/nodeState.js';
export { createBuiltinRegistry, distributionManifest } from './plugins/builtinPlugins.js';
export type { AllowManifest, DistributionClient, DistributionMessage, Submission, SubmitOptions } from './plugins/builtinPlugins.js';
export type { TaskPluginRegistry, WriteReceipt } from './plugins/kinds.js';
export type { ActorEnvironmentCheck } from './actor/checkActorEnvironment.js';
export { checkActorEnvironment } from './actor/checkActorEnvironment.js';
