// The response types the views name with `response:` on their sources and queries: re-exports of what the backend routes answer
// (app-core-cli type-checks the `$sources.x.y` bindings against them).
export type { BoardResponse } from '../backend/routes/boardRoutes.js';
export type { CommentsResponse } from '../backend/routes/commentRoutes.js';
export type { ProjectsResponse, SummaryResponse } from '../backend/routes/projectRoutes.js';
export type {
	ActivityResponse,
	LabelsResponse,
	LinksResponse,
	TaskDetailResponse,
	TaskSearchResponse,
	TasksResponse,
	TreeResponse,
} from '../backend/routes/taskReadRoutes.js';
export type { TypesResponse } from '../backend/routes/typeAndDeleteRoutes.js';

/** `/api/slots/task:project-header` is answered by app-core (no route of this module): the items of an ExtensionSlot. */
export type ProjectHeaderResponse = unknown[];
