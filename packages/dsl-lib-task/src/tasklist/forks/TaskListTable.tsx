/**
 * @fork
 * @upstream none
 * @lacks the table of the task list with the columns of each scope, sort headers and row links; DataTable cannot hide columns by scope or draw the task cells
 * @considered DataTable, SortableColumn, Tooltip
 */
import { Clock, Flag, FolderOpen, User } from 'lucide-react';
import React from 'react';
import { ButtonAction, Tooltip } from '@wadeck-app/dsl-ui';
import { GAP_CONTROLS } from '../../ui/forks/tokens.js';
import { ClaimChip } from '../../kanban/forks/CardFields.js';
import { StatusBadge } from '../../components/forks/StatusBadge.js';
import { relativeTime } from '../../components/forks/ActivityFeed.js';
import { priorityName, statusTone } from '../taskListModel.js';
import type { SortDir, SortKey, TaskListRow } from '../taskListModel.js';
import type { ListScope } from '../useListState.js';

export interface ColumnDef {
	key: SortKey;
	label: string;
}

// @formatter:off
/** The columns of each scope, left to right (the global list has no single set of priorities, nor holders). */
export const COLUMNS: Record<ListScope, ColumnDef[]> = {
	project: [
		{ key: 'id', label: 'ID' },
		{ key: 'title', label: 'Title' },
		{ key: 'status', label: 'Status' },
		{ key: 'priority', label: 'Priority' },
		{ key: 'assignee', label: 'Assignee' },
		{ key: 'created', label: 'Created (UTC)' },
		{ key: 'updated', label: 'Updated' },
	],
	all: [
		{ key: 'project', label: 'Project' },
		{ key: 'id', label: 'ID' },
		{ key: 'title', label: 'Title' },
		{ key: 'status', label: 'Status' },
		{ key: 'created', label: 'Created (UTC)' },
		{ key: 'updated', label: 'Updated' },
	],
};

/** Literal class strings (the stylesheet scan is static): one grid template per scope, from xl (1280 px: with the side menu, lg leaves no room for the title). */
const GRID: Record<ListScope, string> = {
	project: 'xl:grid-cols-[5.5rem_minmax(0,1fr)_7.5rem_8rem_6rem_8rem_7.5rem]',
	all: 'xl:grid-cols-[8rem_5.5rem_minmax(0,1fr)_7.5rem_8rem_7.5rem]',
};
// @formatter:on

/** The direction a first click on a column gives: text A to Z, dates and priority the newest / highest first. */
export function firstDirection(key: SortKey): SortDir {
	return key === 'created' || key === 'updated' || key === 'priority' ? 'desc' : 'asc';
}

/** How a sort reads, for the line under the toolbar and the direction button. */
export function directionText(key: SortKey, dir: SortDir): string {
	if (key === 'created' || key === 'updated') {
		return dir === 'desc' ? 'most recent first' : 'oldest first';
	}
	if (key === 'priority') {
		return dir === 'desc' ? 'highest first' : 'lowest first';
	}
	return dir === 'asc' ? 'A to Z' : 'Z to A';
}

export interface HeaderProps {
	scope: ListScope;
	sort: SortKey;
	dir: SortDir;
	onSort: (key: SortKey) => void;
}

/** The header row: one button per column (`aria-sort` on the column header), hidden below xl where the Sort by select is. */
export function TaskListHeader({ scope, sort, dir, onSort }: HeaderProps): React.ReactElement {
	return (
		<div
			role="row"
			className={`sticky top-0 z-10 max-xl:hidden min-w-0 items-center ${GAP_CONTROLS} rounded-t-lg border-b border-border bg-surface px-3 xl:grid ${GRID[scope]}`}
		>
			{COLUMNS[scope].map(column => {
				const active = sort === column.key;
				return (
					<div
						key={column.key}
						role="columnheader"
						aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}
						className="min-w-0"
					>
						<ButtonAction
							label={column.label}
							variant="ghost"
							size="sm"
							// Not just "Status": the Status filter button has that name too.
							ariaLabel={`Sort by ${column.label.replace(' (UTC)', '')}`}
							trailingIcon={!active ? 'arrow-up-down' : dir === 'asc' ? 'arrow-up' : 'arrow-down'}
							onClick={() => onSort(column.key)}
						/>
					</div>
				);
			})}
		</div>
	);
}

/** Navigates like the row link does, for a text that has to sit above the stretched link to show its tooltip. */
function follow(href: string | undefined): (() => void) | undefined {
	return href === undefined || href === '' ? undefined : () => window.location.assign(href);
}

/** A tooltip around a cell text, only when there is something to say (the text keeps its own layout classes). */
function Hint({
	text,
	fill = false,
	children,
}: {
	text: string | undefined;
	/** The anchor takes the width of its cell, so a truncated text keeps cutting at the cell edge. */
	fill?: boolean;
	children: React.ReactElement;
}): React.ReactElement {
	return text === undefined || text === '' ? (
		children
	) : (
		<Tooltip content={text} shrinkable={!fill} fill={fill}>
			{children}
		</Tooltip>
	);
}

/** The text of a missing value (an em dash, written as an escape: the repository keeps typographic characters out of sources). */
export const NONE = String.fromCharCode(0x2014);

const CELL = 'min-w-0';
const MOBILE_ICON = 'shrink-0 xl:hidden';

export interface RowProps {
	row: TaskListRow;
	scope: ListScope;
	nowMs: number;
}

/** One task: a card below xl (id and status, title, meta line), a grid row from xl (1280 px: with the side menu, lg leaves no room for the title). The title link covers the whole row. */
export function TaskListRowView({ row, scope, nowMs }: RowProps): React.ReactElement {
	const text = row.titleText ?? row.title;
	const tooltip = row.title !== '' ? row.title : text;
	const open = follow(row.href);
	const priority = priorityName(row);
	const priorityMuted = row.priorityIsDefault === true || (row.priorityText ?? '').endsWith('(default)');
	// The route sends '' when a task was never updated (old data): same as absent.
	const updatedAt = row.updatedAt === undefined || row.updatedAt === '' ? undefined : row.updatedAt;
	// The route's short UTC text; the ISO instant cut to the minute when only that is there.
	const updatedExact = row.updated
		? row.updated
		: updatedAt === undefined
			? undefined
			: updatedAt.slice(0, 16).replace('T', ' ');
	// Below xl the card grid uses `max-xl:grid-cols-*`, never a base `grid-cols-*` plus an `xl:` override: the shell loads
	// the sheets of the other modules after ours, they repeat the dsl-ui base utilities, and a later base rule beats our
	// earlier `xl:` rule (seen in the real shell at 1440 px: the card layout stayed). Same reason for `max-xl:hidden`.
	return (
		<div
			role="row"
			data-testid="tasklist-row"
			data-id={row.id}
			className={`relative grid min-w-0 max-xl:grid-cols-[auto_minmax(0,1fr)] items-center gap-2 border-b border-border px-3 max-xl:py-2 last:border-b-0 hover:bg-muted-bg xl:py-1.5 ${GRID[scope]}`}
		>
			<div
				role="cell"
				className={`${CELL} font-mono max-xl:text-xs max-xl:text-muted max-xl:col-start-1 max-xl:row-start-1 xl:text-sm				xl:text-content`}
				>
				{row.taskKey}
				</div>
			<div
				role="cell"
				className={`${CELL} max-xl:col-span-2 max-xl:row-start-2 xl:col-auto ${row.liveClaim ? 'flex flex-wrap items-center gap-2 xl:flex-nowrap' : ''}`}
			>
				{row.href !== undefined && row.href !== '' ? (
					<Hint text={tooltip} fill>
						<a
							href={row.href}
							className="block min-w-0 break-words text-sm font-medium text-content no-underline after:absolute after:inset-0 after:rounded-md focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-primary max-xl:line-clamp-2 xl:truncate"
						>
							{text}
						</a>
					</Hint>
				) : (
					<Hint text={tooltip} fill>
						<span className="block min-w-0 break-words text-sm font-medium text-content max-xl:line-clamp-2 xl:truncate">
							{text}
						</span>
					</Hint>
				)}
				{row.liveClaim ? (
					// Above the stretched title link, so the tooltip is reachable.
					<span className="relative z-[1] min-w-0 max-w-full shrink-0">
						<ClaimChip name={row.liveClaim} detail={row.leaseText} />
					</span>
				) : null}
			</div>
			<div role="cell" className={`${CELL} max-xl:col-start-2 max-xl:row-start-1`}>
				<StatusBadge label={row.status} tone={statusTone(row)} />
			</div>
			<div role="presentation" className="min-w-0 items-center gap-2 max-xl:text-xs text-muted max-xl:flex max-xl:flex-wrap max-xl:col-span-2 max-xl:row-start-3 xl:contents xl:text-sm">
				{scope === 'all' ? (
					<div role="cell" className={`${CELL} flex items-center gap-2 xl:order-first xl:text-content`}>
						<FolderOpen size={12} aria-hidden="true" className={MOBILE_ICON} />
						<Hint text={row.projectPath === undefined ? row.projectName : `${row.projectName ?? ''} (${row.projectPath})`}>
							<span className="truncate">{row.projectName ?? ''}</span>
						</Hint>
					</div>
				) : null}
				{scope === 'project' ? (
					<>
						<div role="cell" className={`${CELL} items-center gap-2 ${priority === '' ? 'max-xl:hidden xl:flex' : 'flex'}`}>
							<Flag size={12} aria-hidden="true" className={MOBILE_ICON} />
							<span className={`truncate ${priorityMuted ? 'text-muted' : 'text-content'}`}>
								{priority === '' ? NONE : (row.priorityText ?? priority)}
							</span>
						</div>
						<div role="cell" className={`${CELL} items-center gap-2 ${row.assignee ? 'flex' : 'max-xl:hidden xl:flex'}`}>
							<User size={12} aria-hidden="true" className={MOBILE_ICON} />
							{row.assignee ? (
								<Hint text={row.leaseText}>
									<span onClick={open} className="relative z-[1] min-w-0 cursor-pointer truncate text-content">
										{row.assignee}
									</span>
								</Hint>
							) : (
								// Nobody is responsible, but a worker may hold the claim: the same tooltip says who.
								<Hint text={row.leaseText}>
									<span className="relative z-[1] text-muted">{NONE}</span>
								</Hint>
							)}
						</div>
					</>
				) : null}
				<div role="cell" className={`${CELL} truncate max-xl:hidden`}>
					<Hint text={row.createdAt}>
						<span>{row.created ?? NONE}</span>
					</Hint>
				</div>
				<div role="cell" className={`${CELL} flex items-center gap-2`}>
					<Clock size={12} aria-hidden="true" className={MOBILE_ICON} />
					<Hint text={updatedExact === undefined ? 'No update date recorded' : `Updated ${updatedExact} UTC`}>
						<span data-testid="tasklist-updated" onClick={open} className="relative z-[1] min-w-0 cursor-pointer truncate">
							{updatedAt === undefined ? NONE : relativeTime(updatedAt, nowMs)}
						</span>
					</Hint>
				</div>
			</div>
		</div>
	);
}
