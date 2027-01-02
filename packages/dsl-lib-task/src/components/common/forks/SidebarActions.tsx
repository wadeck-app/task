/**
 * @fork
 * @upstream none
 * @lacks a sticky side column that keeps a row of actions in place while the rest scrolls; SplitLayout makes the column sticky but neither caps its height nor keeps a part of it fixed
 * @considered SplitLayout, ScrollArea, VerticalStack
 */
import React from 'react';
import { ActionPlacementContext } from '../../../shared/actionPlacementContext.js';

export interface SidebarActionsProps {
	/** The content of the sidebar. @slot tag:layout, tag:display, tag:composite, tag:atomic */
	items: React.ReactNode;
}

/**
 * The sidebar of a page inside `ActionsFrame`: when the page actions are placed here it draws them above the content, and the
 * content scrolls by itself if it is taller than the window (from 1024 px up, where the column is sticky).
 *
 * IN SCOPE: the sidebar of `ActionsFrame`. OUT OF SCOPE: the columns themselves (SplitLayout).
 *
 * @registryCategory disposition
 * @registryTags layout sidebar actions sticky
 */
export function SidebarActions({ items }: SidebarActionsProps): React.ReactElement {
	const actions = React.useContext(ActionPlacementContext)?.sideActions ?? null;
	// The same elements in every placement: a change of placement never remounts the editors of the sidebar.
	return (
		<div data-testid="task-sidebar" className="flex min-w-0 flex-col gap-4">
			{actions !== null ? <div className="flex justify-end">{actions}</div> : null}
			<div
				data-testid="task-sidebar-scroll"
				// 13rem: the sticky offset of the column (8rem), the actions, the gap and a margin at the bottom.
				className={actions !== null ? 'lg:max-h-[calc(100vh-13rem)] lg:overflow-y-auto' : undefined}
			>
				{items}
			</div>
		</div>
	);
}
