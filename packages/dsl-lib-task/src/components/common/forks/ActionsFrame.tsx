/**
 * @fork
 * @upstream none
 * @lacks a page frame that keeps the page actions visible while scrolling and moves them between the breadcrumb row, a sticky row, a menu and the sidebar; PageContent and PageHeader draw one fixed header
 * @considered PageContent, PageHeader, Popover, ActionBar
 */
import {
	ButtonAction,
	HeaderActions,
	IconButton,
	Popover,
	useAbExperiments,
	useAbTest,
	useHasHeaderActionsSlot,
	useRegisterAbTests,
} from '@wadeck-app/dsl-ui';
import { ChevronsLeftRight, ChevronsRightLeft, Ellipsis } from 'lucide-react';
import React from 'react';
import { ActionPlacementContext } from '../../../shared/actionPlacementContext.js';
import type { ActionPlacement } from '../../../shared/actionPlacementContext.js';
import { ICON_SIZE } from '../../../ui/forks/tokens.js';
import { WidthFrame } from './WidthFrame.js';
import type { WidthFrameProps } from './WidthFrame.js';

type Placement = 'crumb' | 'title' | 'line' | 'menu' | 'side';

/** localStorage key of the reader's choice: only `full` is ever stored (the design's own width is the absence of a value). */
const FULL_WIDTH_STORAGE_KEY = 'task.page.width';

function readFullWidthChoice(): boolean {
	try {
		return window.localStorage.getItem(FULL_WIDTH_STORAGE_KEY) === 'full';
	} catch (error) {
		console.warn(
			`[ActionsFrame] the width choice cannot be read from the browser storage: ${(error as Error).message}`
		);
		return false;
	}
}

function saveFullWidthChoice(full: boolean): void {
	try {
		if (full) window.localStorage.setItem(FULL_WIDTH_STORAGE_KEY, 'full');
		else window.localStorage.removeItem(FULL_WIDTH_STORAGE_KEY);
	} catch (error) {
		console.warn(
			`[ActionsFrame] the width choice cannot be saved in the browser storage: ${(error as Error).message}`
		);
	}
}

/** The two-column layout of the page starts here (the `lg` breakpoint); a browser without `matchMedia` counts as wide. */
const WIDE_QUERY = '(min-width: 1024px)';

function useWideWindow(): boolean {
	return React.useSyncExternalStore(
		notify => {
			const query = window.matchMedia?.(WIDE_QUERY);
			query?.addEventListener('change', notify);
			return () => query?.removeEventListener('change', notify);
		},
		() => window.matchMedia?.(WIDE_QUERY).matches ?? true
	);
}

// A row that stays under the shell bar and the breadcrumb row, whose heights the shell publishes (`top-shell-stack`). From
// `lg` it stops before the sidebar (w-80 + gap-6), which is sticky beside it.
const STICKY_ROW = 'sticky top-shell-stack z-20 bg-bg py-2 lg:mr-[21.5rem]';

export interface ActionsFrameProps {
	/** The width of the design (see WidthFrame); the reader can switch to `full`, and the choice is remembered in the browser. */
	width?: WidthFrameProps['width'];
	/** The title of the page. @slot tag:layout, tag:composite, tag:atomic */
	titleItems: React.ReactNode;
	/** The line under the title (id, dates). @slot tag:layout, tag:composite, tag:atomic */
	headerItems: React.ReactNode;
	/** The actions of the page (the delete dialog); the width button goes with them. @slot tag:disposition, tag:atomic */
	actionItems: React.ReactNode;
	/** The page content; its sidebar is a `SidebarActions`. @slot tag:layout, tag:table, tag:form, tag:display, tag:composite, tag:atomic */
	items: React.ReactNode;
}

/**
 * A page with its actions in one of five places (A/B test `task-page-actions`, changed in the shell's A/B dock; where the
 * shell has experiments off, always the breadcrumb row). In every place they stay visible while the page scrolls.
 *
 * IN SCOPE: the title, the line under it, the actions and the width switch. OUT OF SCOPE: columns (SplitLayout).
 *
 * @registryCategory disposition
 * @registryTags layout width page frame actions
 */
export function ActionsFrame({
	width = 'left',
	titleItems,
	headerItems,
	actionItems,
	items,
}: ActionsFrameProps): React.ReactElement {
	const experiments = useAbExperiments();
	const test = useAbTest<Placement>({
		id: 'task-page-actions',
		// Not "Page actions": that is the name of the overflow button.
		label: 'Action placement',
		initial: 'crumb',
		options: {
			crumb: { label: 'Breadcrumb row', hint: 'At the right of the breadcrumb' },
			title: { label: 'Title row', hint: 'At the right of the title, which stays in view' },
			line: { label: 'Header line icons', hint: 'Small icons on the line under the title, which stays in view' },
			menu: { label: 'Overflow menu', hint: 'Behind a "..." button beside the title' },
			side: { label: 'Sidebar', hint: 'Above the sidebar (breadcrumb row below 1024 px)' },
		},
	});
	useRegisterAbTests([test]);

	const wide = useWideWindow();
	const hasHeaderSlot = useHasHeaderActionsSlot();
	const chosen: Placement = experiments?.enabled ? test.value : 'crumb';
	// A stacked sidebar scrolls away with the page: the breadcrumb row takes its actions.
	const wanted: Placement = chosen === 'side' && !wide ? 'crumb' : chosen;
	// A shell without a header slot would drop what is sent to it: the title row takes the actions.
	const placement: Placement = wanted === 'crumb' && !hasHeaderSlot ? 'title' : wanted;

	const [full, setFull] = React.useState<boolean>(readFullWidthChoice);
	const widthLabel = full ? 'Use the standard width' : 'Use the full width';
	const WidthIcon = full ? ChevronsRightLeft : ChevronsLeftRight;
	const toggleWidth = (): void => {
		setFull(!full);
		saveFullWidthChoice(!full);
	};

	const actions = (
		<div className="flex items-center gap-2">
			{actionItems}
			<IconButton
				icon={<WidthIcon size={ICON_SIZE} aria-hidden="true" />}
				aria-label={widthLabel}
				size={placement === 'line' ? 'icon-sm' : 'icon'}
				pressed={full}
				onClick={toggleWidth}
			/>
		</div>
	);
	const menu = (
		<Popover
			ariaLabel="Page actions"
			align="end"
			padded="sm"
			trigger={<IconButton icon={<Ellipsis size={ICON_SIZE} aria-hidden="true" />} aria-label="Page actions" />}
		>
			<div className="flex flex-col gap-2">
				{actionItems}
				<ButtonAction
					label={widthLabel}
					variant="secondary"
					size="md"
					icon={<WidthIcon size={ICON_SIZE} aria-hidden="true" />}
					onClick={toggleWidth}
				/>
			</div>
		</Popover>
	);
	const context: ActionPlacement = {
		buttons: placement === 'line' ? 'icon' : 'labelled',
		sideActions: placement === 'side' ? actions : null,
	};
	const titleSticks = placement === 'title' || placement === 'menu';

	return (
		<ActionPlacementContext.Provider value={context}>
			<WidthFrame
				width={full ? 'full' : width}
				items={
					// The two rows are direct children of the tall column: a sticky row stays as far as its parent reaches.
					<div className="flex min-w-0 flex-col">
						{placement === 'crumb' ? <HeaderActions>{actions}</HeaderActions> : null}
						<div
							data-testid="task-title-row"
							className={`flex min-w-0 flex-wrap items-center justify-end gap-2 ${titleSticks ? STICKY_ROW : 'mb-2'}`}
						>
							{/* On a narrow screen labelled buttons go under the title, which would otherwise be a tall thin column. */}
							{/* Never `flex-1` with `basis-64`: the shell's `flex-1` rule would override the basis. */}
							<div className={`min-w-0 ${placement === 'title' ? 'grow basis-64' : 'flex-1'}`}>
								{titleItems}
							</div>
							{placement === 'title' ? actions : null}
							{placement === 'menu' ? menu : null}
						</div>
						<div
							data-testid="task-line-row"
							className={`flex min-w-0 items-center gap-2 ${placement === 'line' ? STICKY_ROW : 'mb-4'}`}
						>
							<div className="min-w-0 flex-1">{headerItems}</div>
							{placement === 'line' ? actions : null}
						</div>
						{items}
					</div>
				}
			/>
		</ActionPlacementContext.Provider>
	);
}
