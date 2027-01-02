import { createRegistry } from '@wadeck-app/dsl-renderer';
import type { ComponentRegistryEntry } from '@wadeck-app/dsl-renderer';
import { configureTaskUi } from './runtime-config.js';
import {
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
	ReadNoticesEntry,
	ReloadOnFailureEntry,
	LiveReloadEntry,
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
	ActionsFrameEntry,
	SidebarActionsEntry,
} from './generated/entries.js';

export interface TaskLibConfig {
	/** Where the module's pages are mounted, e.g. `/modules/task`. */
	routeBase: string;
}

/**
 * The registry entries the library ships, configured for where the host mounts the pages. Not imported
 * for its side effects: the components build the module's page addresses only once this has been called. The names are the types
 * the views use, prefixed by the host with the module id (`$type: task:SplitLayout`).
 */
export function createTaskLibEntries(config: TaskLibConfig): ComponentRegistryEntry[] {
	configureTaskUi({ routeBase: config.routeBase });

	const registry = createRegistry([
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
		ReadNoticesEntry,
		ReloadOnFailureEntry,
		LiveReloadEntry,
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
		ActionsFrameEntry,
		SidebarActionsEntry,
	]);
	return Object.values(registry);
}

export { ApiProblem } from './actions/problems.js';
export type { BoardStream } from './kanban/useLiveBoard.js';
export type { ActivityFeedProps } from './components/activity/forks/ActivityFeed.js';
export type { CaptionProps } from './components/common/forks/Caption.js';
export type { CommentThreadProps } from './components/activity/forks/CommentThread.js';
export type { InlineTextProps } from './components/common/forks/InlineText.js';
export type { KanbanBoardProps } from './components/board/forks/KanbanBoard.js';
export type { LabelComboboxProps } from './components/properties/forks/LabelCombobox.js';
export type { MetaEditorProps } from './components/properties/forks/MetaEditor.js';
export type { PanelProps } from './components/common/forks/Panel.js';
export type { ProjectAccordionProps } from './components/tasks/forks/ProjectAccordion.js';
export type { PropertyPopoverProps } from './components/properties/forks/PropertyPopover.js';
export type { ReadNoticesProps } from './business/ReadNotices.js';
export type { ReloadOnFailureProps } from './business/ReloadOnFailure.js';
export type { LiveReloadProps } from './business/LiveReload.js';
export type { StatusBadgeProps } from './components/properties/forks/StatusBadge.js';
export type { StatusSelectProps } from './components/properties/forks/StatusSelect.js';
export type { TaskChecklistProps } from './components/tasks/forks/TaskChecklist.js';
export type { TaskListProps } from './components/tasks/forks/TaskList.js';
export type { TaskPickerProps } from './components/tasks/forks/TaskPicker.js';
