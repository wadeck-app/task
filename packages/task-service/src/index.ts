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
export { syncLabels } from './tasks/syncLabels.js';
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
export { appendTaskLog } from './tasks/taskLog.js';
export type { CreateTaskInput, CreateTaskOptions, CreateTaskResult } from './tasks/createTask.js';
export { createTask, normalizeRequester, REQUESTER_MAX, REQUESTER_META_KEY } from './tasks/createTask.js';
export {
	IdempotencyJournalError,
	IdempotencyKeyReuseError,
	IdempotencyUncertainError,
	InvalidIdempotencyKeyError,
} from './idempotency/idempotencyErrors.js';
export { IdempotencyJournal } from './idempotency/idempotencyJournal.js';
export { createWithJournal } from './idempotency/idempotentCreate.js';
export type { ListTasksInput, ListedTask } from './tasks/listTasks.js';
export { listTasks, listForest, createStatusFilter, DEFAULT_ORDER, LIST_LIMIT_MAX } from './tasks/listTasks.js';
export type { ActionableInput, ActionableTask } from './tasks/actionableTasks.js';
export { listActionable, WAITING_LABEL } from './tasks/actionableTasks.js';
export type { NextTaskInput, NextTaskResult } from './tasks/nextTask.js';
export { nextTask, NEXT_MAX_ATTEMPTS } from './tasks/nextTask.js';
export { withFreshReads } from './tasks/freshReads.js';
export type { Keyed } from './tasks/taskKey.js';
export { withTaskKey, withTaskKeyTree, taskKeyOnly, taskLabel } from './tasks/taskKey.js';
export { taskKeyOf, taskNumberOf } from './context/keyResolution.js';
export type { ShowTaskInput, TaskHistory, TaskWithRelations } from './tasks/showTask.js';
export { showTask, showTaskWithRelations, getTaskHistory } from './tasks/showTask.js';
export type { ActivityRow, ActivityRowKind, ActivityTone, TaskActivity } from './tasks/taskActivity.js';
export { describeTaskActivity, getTaskActivity } from './tasks/taskActivity.js';
export type { SetStatusInput, SetStatusResult } from './tasks/setStatus.js';
export { setStatus } from './tasks/setStatus.js';
export type { DanglingLink, LinkTasksInput, LinkTasksResult, TaskLinksReport } from './tasks/links.js';
export { ALL_LINK_NAMES, linkTasks, unlinkTasks, getTaskLinks, readTaskLinks } from './tasks/links.js';
export type { TaskChangeResult } from './tasks/taskFields.js';
export { setType, addLabel, removeLabel, setMeta, unsetMeta, unsetType } from './tasks/taskFields.js';
export { NOT_BEFORE_META_KEY, normalizeNotBefore } from './tasks/notBefore.js';
export type { TaskCommentResult, TaskComments } from './tasks/comments.js';
export { addComment, editComment, listComments, removeComment } from './tasks/comments.js';
export {
	AttachmentNotFoundError,
	readAttachment,
	attachFiles,
	attachmentViews,
	checkTaskAttachments,
	requireTaskAttachments,
} from './tasks/taskAttachments.js';
export type { SetTaskTextInput } from './tasks/setTaskText.js';
export { setTaskText } from './tasks/setTaskText.js';
// Priority, assignee and claim (stage 1 of .claude/plans/2026-11-14_priority-assignee-claim.md).
export { setTaskPriority, clearTaskPriority } from './tasks/taskPriority.js';
export { setTaskAssignee, clearTaskAssignee } from './tasks/taskAssignee.js';
export type { ClaimTaskInput, ClaimTaskResult, ClaimedTask, ReleaseTaskResult } from './tasks/taskClaim.js';
export { claimTask, releaseTask } from './tasks/taskClaim.js';
export { TaskClosedError } from './tasks/taskClosedError.js';
export type { SplitText } from './tasks/taskText.js';
export {
	HEADLINE_MAX_LENGTH,
	bodyAddsInfo,
	headlineOf,
	splitHeadline,
	taskDescription,
	withDescription,
} from './tasks/taskText.js';
export type { SearchTasksInput, TaskSearchHit } from './tasks/searchTasks.js';
export { SEARCH_DEFAULT_LIMIT, SEARCH_MAX_LIMIT, searchTasks } from './tasks/searchTasks.js';
export type { LabelCount } from './tasks/listLabels.js';
export { listLabels } from './tasks/listLabels.js';
export { setParent, removeParent, listChildren, listAncestors, getFullTree } from './tasks/hierarchy.js';
export type {
	DeleteFilterField,
	DeleteSelector,
	PlanDeleteInput,
	DeletePlan,
	ExecuteDeleteResult,
} from './tasks/deleteTasks.js';
export { planDelete, executeDelete } from './tasks/deleteTasks.js';
export type { DeleteSelection, DeleteSelectionProblem } from './tasks/deleteSelection.js';
export { selectDeleteTargets, describeDeleteEffects } from './tasks/deleteSelection.js';
export type { StatusInfo } from './projects/listStatuses.js';
export { listStatuses } from './projects/listStatuses.js';
export { listTypes, addType, removeType } from './tasks/taskTypes.js';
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
export type { Blocker, BlockerSummary, ChildrenSummary } from './tasks/taskProgress.js';
export { describeBlockers, summarizeChildren } from './tasks/taskProgress.js';
export type { AllowEntriesReport, AllowManifest } from './strategy/strategyAllowEntries.js';
export {
	NO_ALLOW_ENTRY_MESSAGE,
	buildAllowManifest,
	detectBatchAllow,
	listAllowEntries,
	listMachineProjects,
} from './strategy/strategyAllowEntries.js';
export type { MachineProjectUse, MachineProjectsReport } from './strategy/strategyAllowEntries.js';
export type { AccessSummary, AllowSetInfo } from './strategy/strategyAccess.js';
export { pipeCommand } from './strategy/strategyAccess.js';
export type { AccessAdvice, AccessState, BatchAllowSupport, TransportAllowEntry } from './plugins/kinds.js';
export type { StrategyCheck } from './strategy/strategyCheck.js';
export { checkStrategy } from './strategy/strategyCheck.js';
export type { CapabilityRow, FillRow, StrategyReport, StrategyTarget, TokenRow } from './strategy/strategyReport.js';
export { showStrategy } from './strategy/strategyReport.js';
export type { CheckLine, ReadNotice } from './plugins/kinds.js';
export { StrategyConfigError } from './strategy/strategyConfig.js';
export { renderGuideText as renderGithubTokenGuide } from './plugins/githubTokenGuide.js';
export { RemovedConfigKeyError, HOOKS_REMOVED_HINT } from './projects/removedConfigKey.js';
// task migrate (design 1.8): the engine over any two backends, and the entry over two registered projects.
export type { MigrateProjectsInput } from './migrate/migrateProjects.js';
export { migrateProjects } from './migrate/migrateProjects.js';
export type { MigrateInPlaceInput } from './migrate/migrateInPlace.js';
export { BACKUP_SUFFIX as IN_PLACE_BACKUP_SUFFIX, migrateInPlace } from './migrate/migrateInPlace.js';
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
// `task serve`: the server side of the remote strategy (stage 4).
export type { RunningTaskServer, TaskServerOptions } from './server/taskServer.js';
export { TaskServerStartError, resolveMaxHops, startTaskServer } from './server/taskServer.js';
export type { StdioAnswer, StdioServerOptions } from './server/stdioServer.js';
export { STDIO_ENVELOPE_ALLOWANCE, serveStdioRequest } from './server/stdioServer.js';
export { MIN_TOKEN_LENGTH } from './server/serverAuth.js';
export { eventSinkFor, eventsRaisedByServer } from './events/eventsRaisedByServer.js';
export type { ServerTokenInput, TokenOrigin } from './server/serverToken.js';
export { DEFAULT_TOKEN_ENV, resolveServerToken } from './server/serverToken.js';

// task strategy migrate: the background move of the tasks of a migrating project (phase P3 of the migrating wrapper).
export { openMigration, openMigrationControl } from './migrate/migrationService.js';
export type { AbortInput, AbortResult, FinalizeResult, MigrationEndInput } from './migrate/migrationEnd.js';
export { ABORT_BACKUP_SUFFIX, abortProjectMigration, finalizeProjectMigration } from './migrate/migrationEnd.js';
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
export { launchWorker, windowsLaunchScript } from './migrate/workerLaunch.js';
export type { LaunchDeps, LaunchSpec, SpawnOptions, SpawnedProcess } from './migrate/workerLaunch.js';
export { assignTask } from './distribute/assignTask.js';
export type { AssignInput, AssignResult } from './distribute/assignTask.js';
export { applyResults } from './distribute/applyResults.js';
export type { ApplyOptions, ApplyOutcome, ApplyResults } from './distribute/applyResults.js';
export { selectWire, TRANSPORTS } from './distribute/selectWire.js';
export { WireError, UnknownTransportError, TransportNotImplementedError } from './distribute/wire.js';
export type { TaskWire } from './distribute/wire.js';
