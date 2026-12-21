import { createRegistry } from '@wadeck-app/dsl-renderer';
import type { ComponentRegistryEntry } from '@wadeck-app/dsl-renderer';
import { configureTaskUi } from './runtime-config.js';
import { setTaskApi } from './taskApi.js';
import type { TaskApi } from './taskApi.js';
import {
	ActionSelectEntry,
	BreadcrumbTrailEntry,
	CaptionEntry,
	CommentComposerEntry,
	CommentThreadEntry,
	ControlButtonEntry,
	InlineTextEntry,
	KanbanBoardEntry,
	LabelChipsEntry,
	LabelComboboxEntry,
	MetaEditorEntry,
	PanelEntry,
	ProgressSummaryEntry,
	PropertyListEntry,
	PropertyPopoverEntry,
	PropertyRowEntry,
	StatusBadgeEntry,
	StatusSelectEntry,
	ActivityFeedEntry,
	BoardSettingsEntry,
	TaskChecklistEntry,
	TaskListEntry,
	TaskPickerEntry,
	TaskRowListEntry,
	TimelineEntry,
	ProjectAccordionEntry,
	TitleTextEntry,
	WidthFrameEntry,
} from './generated/entries.js';

export interface TaskLibConfig {
	/** The host's typed client of the module's API (see `taskApi.ts`; temporary, TODO(2026-12-26)). */
	api: TaskApi;
	/** Where the module's pages are mounted, e.g. `/modules/task`. */
	routeBase: string;
}

/**
 * The registry entries the library ships, configured for where the host mounts the API and the pages. Not imported
 * for its side effects: the components talk to the module only once this has been called. The names are the types
 * the views use, prefixed by the host with the module id (`$type: task:SplitLayout`).
 */
export function createTaskLibEntries(config: TaskLibConfig): ComponentRegistryEntry[] {
	configureTaskUi({ routeBase: config.routeBase });
	setTaskApi(config.api);

	const registry = createRegistry([
		ActionSelectEntry,
		BreadcrumbTrailEntry,
		CaptionEntry,
		CommentComposerEntry,
		CommentThreadEntry,
		ControlButtonEntry,
		InlineTextEntry,
		KanbanBoardEntry,
		LabelChipsEntry,
		LabelComboboxEntry,
		MetaEditorEntry,
		PanelEntry,
		ProgressSummaryEntry,
		PropertyListEntry,
		PropertyPopoverEntry,
		PropertyRowEntry,
		StatusBadgeEntry,
		StatusSelectEntry,
		ActivityFeedEntry,
		BoardSettingsEntry,
		TaskChecklistEntry,
		TaskListEntry,
		TaskPickerEntry,
		TaskRowListEntry,
		TimelineEntry,
		ProjectAccordionEntry,
		TitleTextEntry,
		WidthFrameEntry,
	]);
	return Object.values(registry);
}

export { ApiProblem, MAX_STREAM_ERRORS } from './taskApi.js';
export type { BoardLinkState, BoardWatch, BoardWatchEvents, JsonValue, TaskApi, TaskSearchQuery } from './taskApi.js';
