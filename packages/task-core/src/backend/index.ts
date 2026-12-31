// Barrel of the backend port (re-exported by ../index.ts).
export type {
	ActivitySupport,
	BackendCapabilities,
	BackendKind,
	ConcurrencySupport,
	DeleteSupport,
	EventSupport,
	HierarchySupport,
	HistorySupport,
	IdSupport,
	SearchSupport,
	StatusSupport,
	WriteSupport,
} from './capabilities.js';
export { BACKEND_CAPABILITY_NAMES, BACKEND_KINDS, LOCAL_CAPABILITIES } from './capabilities.js';
export {
	BackendAuthError,
	BackendDataError,
	BackendLimitError,
	BackendRejectedError,
	BackendTimeoutError,
	BackendUnreachableError,
	PartialWriteError,
	RateLimitedError,
	StaleRevisionError,
	UnsupportedByBackendError,
} from './backendErrors.js';
export type {
	AddCommentOptions,
	BackendClaimInput,
	BackendClaimResult,
	BackendReleaseResult,
	ReleaseOptions,
	BackendCommentChange,
	BackendCommentEdit,
	LabelSyncEntry,
	LabelSyncReport,
	CreateTaskInput,
	BackendDeleteResult,
	EventPublisher,
	Published,
	SetAssigneeOptions,
	TextChange,
	WrittenRecord,
	LabelCount,
	ListQuery,
	MigratedCreateInput,
	Page,
	ResolvedTask,
	StampOptions,
	TaskBackend,
	VersionedRecord,
	WriteOptions,
	AddAttachmentsOptions,
} from './TaskBackend.js';
export {
	PartialCreateError,
	PartialDeleteSetError,
	assertCreateSupported,
	byCaller,
	createWithFields,
	deleteSet,
	textWrite,
} from './compound.js';
export type { CreateStepName } from './compound.js';
export type { BackendTraits, MigrationCostModelResult, MigrationTaskFacts } from './traits.js';
export { LOCAL_TRAITS, NO_TRAITS } from './traits.js';
export { LocalFileBackend, createLocalBackend, revisionOf } from './LocalFileBackend.js';
