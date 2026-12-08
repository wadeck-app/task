// Public barrel for @wadeck-app/task-service.
// Use-case layer shared by task-cli and the task app-module: no console, no process.exit, no argv.
export type { TaskServiceContext } from './context.js';
export type { OpenTaskContextInput } from './openContext.js';
export { openResolvedProject, openTaskContext } from './openContext.js';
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
} from './errors.js';
export type { ProjectFailure } from './errors.js';
export type { ErrorDescription, ErrorKind } from './describeError.js';
export { describeError, isRemoteFailure } from './describeError.js';
export { syncLabels } from './syncLabels.js';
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
} from './events.js';
export { deliverEvents } from './events.js';
export type {
	EventPublisher,
	PublishOutcome,
	PublisherHooks,
	QueueEventSink,
	QueueEventSinkOptions,
	RegisterEventsOutcome,
} from './queueEventSink.js';
export { createQueueEventSink } from './queueEventSink.js';
export type { QueueEventDeclaration } from './queueEventDeclarations.js';
export { queueEventDeclarations, queueEventDeclarationsHash } from './queueEventDeclarations.js';
export type { DeclareEventsOutcome } from './declareTaskEvents.js';
export { appendTaskLog } from './taskLog.js';
export type { CreateTaskInput, CreateTaskOptions, CreateTaskResult } from './createTask.js';
export { createTask, normalizeRequester, REQUESTER_MAX, REQUESTER_META_KEY } from './createTask.js';
export {
	IdempotencyJournalError,
	IdempotencyKeyReuseError,
	IdempotencyUncertainError,
	InvalidIdempotencyKeyError,
} from './idempotency/idempotencyErrors.js';
export { IdempotencyJournal } from './idempotency/idempotencyJournal.js';
export { createWithJournal } from './idempotency/idempotentCreate.js';
export type { ListTasksInput, ListedTask } from './listTasks.js';
export { listTasks, listForest, createStatusFilter, DEFAULT_ORDER, LIST_LIMIT_MAX } from './listTasks.js';
export type { ActionableInput, ActionableTask } from './actionableTasks.js';
export { listActionable, WAITING_LABEL } from './actionableTasks.js';
export type { NextTaskInput, NextTaskResult } from './nextTask.js';
export { nextTask, NEXT_MAX_ATTEMPTS } from './nextTask.js';
export { withFreshReads } from './freshReads.js';
export type { ShowTaskInput, TaskHistory, TaskWithRelations } from './showTask.js';
export { showTask, showTaskWithRelations, getTaskHistory } from './showTask.js';
export type { ActivityRow, ActivityRowKind, ActivityTone, TaskActivity } from './taskActivity.js';
export { describeTaskActivity, getTaskActivity } from './taskActivity.js';
export type { SetStatusInput, SetStatusResult } from './setStatus.js';
export { setStatus } from './setStatus.js';
export type { DanglingLink, LinkTasksInput, LinkTasksResult, TaskLinksReport } from './links.js';
export { ALL_LINK_NAMES, linkTasks, unlinkTasks, getTaskLinks, readTaskLinks } from './links.js';
export type { TaskChangeResult } from './taskFields.js';
export { setType, addLabel, removeLabel, setMeta, unsetMeta, unsetType } from './taskFields.js';
export type { TaskCommentResult, TaskComments } from './comments.js';
export { addComment, editComment, listComments, removeComment } from './comments.js';
export type { SetTaskTextInput } from './setTaskText.js';
export { setTaskText } from './setTaskText.js';
// Priority, assignee and claim (stage 1 of .claude/plans/2026-11-14_priority-assignee-claim.md).
export { setTaskPriority, clearTaskPriority } from './taskPriority.js';
export { setTaskAssignee, clearTaskAssignee } from './taskAssignee.js';
export type { ClaimTaskInput, ClaimTaskResult, ClaimedTask, ReleaseTaskResult } from './taskClaim.js';
export { claimTask, releaseTask } from './taskClaim.js';
export { TaskClosedError } from './taskClosedError.js';
export type { SplitText } from './taskText.js';
export {
	HEADLINE_MAX_LENGTH,
	bodyAddsInfo,
	headlineOf,
	splitHeadline,
	taskDescription,
	withDescription,
} from './taskText.js';
export type { SearchTasksInput, TaskSearchHit } from './searchTasks.js';
export { SEARCH_DEFAULT_LIMIT, SEARCH_MAX_LIMIT, searchTasks } from './searchTasks.js';
export type { LabelCount } from './listLabels.js';
export { listLabels } from './listLabels.js';
export { setParent, removeParent, listChildren, listAncestors, getFullTree } from './hierarchy.js';
export type {
	DeleteFilterField,
	DeleteSelector,
	PlanDeleteInput,
	DeletePlan,
	ExecuteDeleteResult,
} from './deleteTasks.js';
export { planDelete, executeDelete } from './deleteTasks.js';
export type { DeleteSelection, DeleteSelectionProblem } from './deleteSelection.js';
export { selectDeleteTargets, describeDeleteEffects } from './deleteSelection.js';
export type { StatusInfo } from './listStatuses.js';
export { listStatuses } from './listStatuses.js';
export { listTypes, addType, removeType } from './taskTypes.js';
export {
	BoardConfigError,
	BOARD_COLUMN_NAME_MAX,
	clearBoardColumns,
	saveBoardColumns,
	saveBoardCard,
	clearBoardCard,
	unmappedStatuses,
	validateBoard,
} from './boardConfig.js';
export { getTaskConfigDir, getTaskLogDir } from './configDir.js';
export type { ProjectHealth } from './projectsHealth.js';
export type { InspectedProject } from './projectsHealth.js';
export { describeProblem, inspectKnownProjects, messageWithHint } from './projectsHealth.js';
export type {
	ProjectOverview,
	ProjectsSummary,
	ProjectTask,
	ReadableProject,
	ListTasksAcrossProjectsInput,
	TasksAcrossProjects,
} from './projectsOverview.js';
export { summarizeProject, summarizeProjects, listTasksAcrossProjects } from './projectsOverview.js';
export type {
	ProjectSource,
	ResolveProjectFromArgsInput,
	ResolveProjectInput,
	ResolvedProject,
} from './resolveProject.js';
export {
	readProjectOption,
	resolveProject,
	resolveProjectFromArgs,
	resolveProjectReference,
} from './resolveProject.js';
export type { ProjectOption } from '@wadeck-app/project-sdk';
export type { KnownProject, KnownProjects, ListKnownProjectsOptions, ProjectPriorityLevel, Rankable } from './knownProjects.js';
export { compareByImportance, listKnownProjects } from './knownProjects.js';
export type { TaskStorage } from './storage.js';
export { ownConfigFile } from './storage.js';
export type { Blocker, BlockerSummary, ChildrenSummary } from './taskProgress.js';
export { describeBlockers, summarizeChildren } from './taskProgress.js';
export type { AllowEntriesReport, AllowManifest } from './strategyAllowEntries.js';
export {
	NO_ALLOW_ENTRY_MESSAGE,
	buildAllowManifest,
	detectBatchAllow,
	listAllowEntries,
	listMachineProjects,
} from './strategyAllowEntries.js';
export type { MachineProjectUse, MachineProjectsReport } from './strategyAllowEntries.js';
export type { AccessSummary, AllowSetInfo } from './strategyAccess.js';
export { pipeCommand } from './strategyAccess.js';
export type { AccessAdvice, AccessState, BatchAllowSupport, TransportAllowEntry } from './plugins/kinds.js';
export type { StrategyCheck } from './strategyCheck.js';
export { checkStrategy } from './strategyCheck.js';
export type { CapabilityRow, FillRow, StrategyReport, StrategyTarget, TokenRow } from './strategyReport.js';
export { showStrategy } from './strategyReport.js';
export type { CheckLine, ReadNotice } from './plugins/kinds.js';
export { StrategyConfigError } from './strategyConfig.js';
export { renderGuideText as renderGithubTokenGuide } from './plugins/githubTokenGuide.js';
export { RemovedConfigKeyError, HOOKS_REMOVED_HINT } from './removedConfigKey.js';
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
export { eventSinkFor, eventsRaisedByServer } from './eventsRaisedByServer.js';
export type { ServerTokenInput, TokenOrigin } from './server/serverToken.js';
export { DEFAULT_TOKEN_ENV, resolveServerToken } from './server/serverToken.js';

// task strategy migrate: the background move of the tasks of a migrating project (phase P3 of the migrating wrapper).
export { openMigration, openMigrationControl } from './migrationService.js';
export type { AbortInput, AbortResult, FinalizeResult, MigrationEndInput } from './migrationEnd.js';
export { ABORT_BACKUP_SUFFIX, abortProjectMigration, finalizeProjectMigration } from './migrationEnd.js';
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
export { launchWorker, windowsLaunchScript } from './workerLaunch.js';
export type { LaunchDeps, LaunchSpec, SpawnOptions, SpawnedProcess } from './workerLaunch.js';
