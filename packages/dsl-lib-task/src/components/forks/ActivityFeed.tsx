/**
 * @fork
 * @upstream none
 * @lacks the dated history and comments of one task with an all, comments and history filter and one row shape per kind of change; VerticalTimeline shows the steps of a process, not the events of a record
 * @considered VerticalTimeline, Tabs, NoticeList
 */
import {
	ArrowRight,
	ArrowRightLeft,
	FileText,
	Flag,
	GitBranch,
	Link2,
	LockOpen,
	MessageSquare,
	MessageSquareX,
	Pencil,
	Plus,
	Shapes,
	SlidersHorizontal,
	Tag,
	Trash2,
	Unlink,
	User,
	UserCheck,
	UserMinus,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import React, { useId, useState } from 'react';
import { TONE_DOT, TONE_TEXT, toneOf } from '../../tones.js';
import {
	COLLAPSE_CHARS,
	detailsLength,
	filterLabel,
	HISTORY_KINDS,
	KIND_TONE,
	matches,
	normalKind,
	relativeTime,
	sides,
} from '../../activityModel.js';
import type { ActivityDetails, ActivityRow } from '../../activityModel.js';
import {
	CONTROL_H,
	CONTROL_RADIUS,
	CONTROL_TEXT,
	FOCUS_RING,
	GAP_BLOCKS,
	GAP_CONTROLS,
	ICON_SIZE,
} from '../../ui/forks/tokens.js';

export type { ActivityDetails, ActivityRow };
export { HISTORY_KINDS, relativeTime };

export interface ActivityFeedProps {
	/** What happened, newest first (kept in the given order). */
	rows: ActivityRow[];
	/** The filter tabs, in order: `all`, `history`, or a kind. One filter hides the tabs. */
	filters?: string[];
	/** The number to print in each tab; computed from the rows when absent. */
	counts?: Record<string, number>;
	/** Rows shown before "Show more", and added by each click. */
	pageSize?: number;
	/** Shown when there is nothing to list under `all`. */
	emptyText?: string;
	/** The instant "now" for the relative times (ISO 8601). Defaults to the clock. */
	now?: string;
	/** The filter selected first; the first filter when it is not one of the filters. */
	defaultFilter?: string;
	/**
	 * Shown INSTEAD of the comment rows while the `comments` filter is selected (a thread with its own actions).
	 * @slot tag:layout, tag:display, tag:composite, tag:atomic, tag:form
	 */
	commentsContent?: React.ReactNode;
	/**
	 * Always shown above the filter, whatever the filter (a comment composer).
	 * @slot tag:layout, tag:display, tag:composite, tag:atomic, tag:form
	 */
	composer?: React.ReactNode;
}

// @formatter:off
const KIND_ICON: Record<string, LucideIcon> = {
	created: Plus,
	status: ArrowRightLeft,
	type: Shapes,
	parent: GitBranch,
	'child-added': GitBranch,
	'child-removed': GitBranch,
	link: Link2,
	unlink: Unlink,
	label: Tag,
	meta: SlidersHorizontal,
	unblocked: LockOpen,
	title: Pencil,
	description: FileText,
	text: Pencil,
	comment: MessageSquare,
	'comment-edited': Pencil,
	'comment-removed': MessageSquareX,
	priority: Flag,
	assignee: User,
	claim: UserCheck,
	release: UserMinus,
	deleted: Trash2,
};

function Details({ details }: { details: NonNullable<ActivityRow['details']> }): React.ReactElement {
	const { before, after } = typeof details === 'string' ? { before: undefined, after: undefined } : sides(details);
	const long = detailsLength(details) > COLLAPSE_CHARS;
	const [open, setOpen] = useState(false);
	const collapsed = long && !open;
	return (
		<div className="mt-1 flex flex-col items-start gap-2">
			<div
				data-testid="activity-details"
				data-collapsed={collapsed ? 'true' : 'false'}
				style={
					collapsed
						? {
								display: '-webkit-box',
								WebkitLineClamp: 2,
								WebkitBoxOrient: 'vertical',
								overflow: 'hidden',
							}
						: undefined
				}
				className="min-w-0 max-w-full whitespace-pre-wrap break-words text-xs text-content"
			>
				{typeof details === 'string' ? (
					details
				) : (
					<>
						{before !== undefined ? <span className="text-muted line-through">{before}</span> : null}
						{before !== undefined && after !== undefined ? (
							<ArrowRight size={12} aria-hidden="true" className="mx-1 inline text-muted" />
						) : null}
						{after !== undefined ? <span className="font-medium">{after}</span> : null}
					</>
				)}
			</div>
			{long ? (
				<button
					type="button"
					aria-expanded={open}
					onClick={() => setOpen(!open)}
					className={`${CONTROL_RADIUS} text-xs font-medium text-muted underline ${FOCUS_RING}`}
				>
					{open ? 'Hide details' : 'Show details'}
				</button>
			) : null}
		</div>
	);
}

function Row({ row, nowMs }: { row: ActivityRow; nowMs: number }): React.ReactElement {
	const kind = normalKind(row.kind);
	const Icon = KIND_ICON[kind];
	const tone = toneOf(row.tone ?? KIND_TONE[kind] ?? 'neutral');
	return (
		<li data-testid="activity-row" data-kind={row.kind} className={`flex ${GAP_CONTROLS} pb-4`}>
			<span className="mt-0.5 flex w-5 shrink-0 justify-center">
				{Icon ? (
					<span data-testid="activity-icon" className={TONE_TEXT[tone]}>
						<Icon size={ICON_SIZE + 2} aria-hidden="true" />
					</span>
				) : (
					<span
						data-testid="activity-dot"
						aria-hidden="true"
						className={`mt-1.5 h-2 w-2 rounded-full ${TONE_DOT[tone === 'neutral' ? 'neutral' : tone]}`}
					/>
				)}
			</span>
			<div className="min-w-0 flex-1">
				{row.kind === 'comment' ? (
					<>
						{row.actor !== undefined && row.actor !== '' ? (
							<span
								data-testid="activity-actor"
								className="block break-words text-sm font-medium text-content"
							>
								{row.actor}
							</span>
						) : null}
						{/* The whole comment: line breaks kept, long words wrapped. */}
						<p
							data-testid="activity-comment-text"
							className="m-0 whitespace-pre-wrap break-words text-sm text-content"
						>
							{row.text}
						</p>
					</>
				) : (
					<p className="m-0 break-words text-sm text-content">{row.text}</p>
				)}
				{row.details !== undefined && row.details !== '' ? <Details details={row.details} /> : null}
				<time
					dateTime={row.at}
					title={Number.isNaN(Date.parse(row.at)) ? row.at : new Date(row.at).toISOString()}
					className="text-xs text-muted"
				>
					{relativeTime(row.at, nowMs)}
				</time>
			</div>
		</li>
	);
}

/**
 * The activity of a task: one feed with a lucide icon per kind, day headings, relative times (the absolute UTC
 * instant in the tooltip), collapsible change previews, filter tabs with counts ("All", "Comments", "History") and
 * "Show more" after 15 rows. Filtering is client side, from `rows[].kind` (see HISTORY_KINDS).
 *
 * IN SCOPE: reading what happened to one task. OUT OF SCOPE: adding a comment, server paging.
 *
 * @registryCategory composite
 * @registryTags activity history feed timeline filter tabs
 */
export function ActivityFeed({
	rows,
	filters = ['all', 'history'],
	counts,
	pageSize = 15,
	emptyText = 'No activity yet',
	now,
	defaultFilter,
	commentsContent,
	composer,
}: ActivityFeedProps): React.ReactElement {
	const baseId = useId();
	const list = (Array.isArray(rows) ? rows : []).filter(
		(row): row is ActivityRow => typeof row === 'object' && row !== null && typeof row.text === 'string'
	);
	const tabs = (Array.isArray(filters) && filters.length > 0 ? filters : ['all']).filter(f => typeof f === 'string');
	const [selected, setSelected] = useState(
		defaultFilter !== undefined && tabs.includes(defaultFilter) ? defaultFilter : (tabs[0] ?? 'all')
	);
	const [shown, setShown] = useState(pageSize);
	const filter = tabs.includes(selected) ? selected : (tabs[0] ?? 'all');
	const parsedNow = now === undefined ? Number.NaN : Date.parse(now);
	const nowMs = Number.isNaN(parsedNow) ? Date.now() : parsedNow;

	const filtered = list.filter(row => matches(filter, row));
	const visible = filtered.slice(0, shown);
	const left = filtered.length - visible.length;
	const groups: { name: string; rows: ActivityRow[] }[] = [];
	for (const row of visible) {
		const name =
			row.group !== undefined && row.group !== ''
				? row.group
				: Number.isNaN(Date.parse(row.at))
					? 'Unknown date'
					: new Date(row.at).toISOString().slice(0, 10);
		const last = groups[groups.length - 1];
		if (last && last.name === name) {
			last.rows.push(row);
		} else {
			groups.push({ name, rows: [row] });
		}
	}

	const choose = (id: string): void => {
		setSelected(id);
		setShown(pageSize);
	};
	const tabId = (id: string): string => `${baseId}-tab-${id}`;
	const showTabs = tabs.length > 1;
	const countOf = (id: string): number => counts?.[id] ?? list.filter(row => matches(id, row)).length;
	const slotted = filter === 'comments' && commentsContent !== undefined && commentsContent !== null;
	const composerNode = composer === undefined || composer === null ? null : composer;

	const onTabKey = (event: React.KeyboardEvent, index: number): void => {
		let target = -1;
		if (event.key === 'ArrowRight') {
			target = (index + 1) % tabs.length;
		} else if (event.key === 'ArrowLeft') {
			target = (index - 1 + tabs.length) % tabs.length;
		} else if (event.key === 'Home') {
			target = 0;
		} else if (event.key === 'End') {
			target = tabs.length - 1;
		}
		if (target >= 0) {
			event.preventDefault();
			const id = tabs[target]!;
			choose(id);
			document.getElementById(tabId(id))?.focus();
		}
	};

	return (
		<div data-testid="activity-feed" className={`flex flex-col ${GAP_BLOCKS}`}>
			{composerNode}
			{showTabs ? (
				<div role="tablist" aria-label="Activity filter" className={`flex flex-wrap ${GAP_CONTROLS}`}>
					{tabs.map((id, index) => {
						const active = id === filter;
						const count = countOf(id);
						return (
							<button
								key={id}
								id={tabId(id)}
								type="button"
								role="tab"
								aria-selected={active}
								aria-controls={`${baseId}-panel`}
								tabIndex={active ? 0 : -1}
								onClick={() => choose(id)}
								onKeyDown={event => onTabKey(event, index)}
								className={`inline-flex ${CONTROL_H} items-center ${GAP_CONTROLS} ${CONTROL_RADIUS} px-3 ${CONTROL_TEXT} font-medium ${FOCUS_RING} ${active ? 'bg-muted-bg text-content' : 'text-muted hover:text-content'}`}
							>
								<span>{filterLabel(id)}</span>
								<span className="rounded-full bg-surface px-2 text-xs text-muted">{count}</span>
							</button>
						);
					})}
				</div>
			) : null}
			<div
				id={`${baseId}-panel`}
				role={showTabs ? 'tabpanel' : undefined}
				aria-labelledby={showTabs ? tabId(filter) : undefined}
				className={`flex flex-col ${GAP_BLOCKS}`}
			>
				{slotted ? (
					commentsContent
				) : filtered.length === 0 ? (
					<p data-testid="activity-empty" className="text-sm text-muted">
						{filter === 'all' ? emptyText : `No ${filterLabel(filter).toLowerCase()} yet`}
					</p>
				) : (
					groups.map((group, index) => (
						<section key={`${group.name}-${index}`} data-testid="activity-group">
							<h4 className="mb-2 text-xs font-semibold tracking-wide text-muted">{group.name}</h4>
							<ol className="m-0 list-none p-0">
								{group.rows.map((row, i) => (
									<Row key={`${row.at}-${row.kind}-${i}`} row={row} nowMs={nowMs} />
								))}
							</ol>
						</section>
					))
				)}
				{left > 0 && !slotted ? (
					<button
						type="button"
						onClick={() => setShown(current => current + pageSize)}
						className={`self-start ${CONTROL_H} ${CONTROL_RADIUS} border border-border bg-surface px-3 ${CONTROL_TEXT} font-medium text-content ${FOCUS_RING}`}
					>
						{`Show more (${left} left)`}
					</button>
				) : null}
			</div>
		</div>
	);
}
