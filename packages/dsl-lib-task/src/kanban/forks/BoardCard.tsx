/**
 * @fork
 * @upstream none
 * @lacks the draggable card of a kanban board; no dsl-ui card is draggable
 * @considered Card, ContextMenu, ListRow, IconButton, Tooltip
 */
import { ArrowRightLeft } from 'lucide-react';
import { ContextMenu, IconButton, Tooltip } from '@wadeck-app/dsl-ui';
import type { ContextMenuItem } from '@wadeck-app/dsl-ui';
import React from 'react';
import {
	CONTROL_RADIUS,
	GAP_CONTROLS,
	ICON_SIZE,
	PILL_RADIUS,
} from '../../ui/forks/tokens.js';
import { TONE_DOT, TONE_PILL, toneOf } from '../../tones.js';
import type { BoardCardData, BoardColumnData } from '../boardModel.js';
import type { BoardView } from '../boardView.js';
import { ClaimChip, renderCardField, TITLE_CLAMP } from './CardFields.js';
import type { CardLayout } from '../cardLayout.js';

const MAX_LABELS = 3;

function priorityTone(priority: string): 'danger' | 'warning' | 'neutral' {
	const key = priority.toLowerCase();
	return key === 'urgent' ? 'danger' : key === 'high' ? 'warning' : 'neutral';
}

/** A column heading is shown in the "Move to" menu unless it only repeats the one status it holds. */
function showsHeading(column: BoardColumnData): boolean {
	return column.statuses.length !== 1 || column.statuses[0]!.name !== column.label;
}

/** The "Move to" menu of a card: the keyboard and touch way to change its status. Every status, grouped by column. */
export function MoveMenu({
	card,
	from,
	columns,
	disabled,
	onMove,
}: {
	card: BoardCardData;
	/** The current status of the card. */
	from: string;
	columns: BoardColumnData[];
	disabled: boolean;
	onMove: (id: string, status: string) => void;
}): React.ReactElement {
	const groups = columns
		.map(column => ({ column, targets: column.statuses.filter(status => status.name !== from) }))
		.filter(group => group.targets.length > 0);
	const count = groups.reduce((total, group) => total + group.targets.length, 0);

	const items: ContextMenuItem[] = [];
	let inGroup = false;
	for (const { column, targets } of groups) {
		if (showsHeading(column)) {
			items.push({ label: column.label, heading: true });
			inGroup = true;
		} else if (inGroup) {
			// The items after a heading belong to its group: a column without heading must close it.
			items.push({ label: '', separator: true });
			inGroup = false;
		}
		for (const target of targets) {
			items.push({
				label: target.name,
				icon: (
					<span className={`inline-block h-2 w-2 shrink-0 ${PILL_RADIUS} ${TONE_DOT[toneOf(target.tone)]}`} />
				),
				onClick: () => onMove(card.id, target.name),
			});
		}
	}

	return (
		// The 32 px button must not make the id row taller than its text: it overlaps the card padding instead (less space under the id).
		<span className="relative -my-1.5 inline-flex shrink-0">
			<ContextMenu
				side="bottom"
				align="end"
				items={items}
				trigger={
					<IconButton
						icon={<ArrowRightLeft size={ICON_SIZE} aria-hidden="true" />}
						aria-label={`Move ${card.taskKey} to another status`}
						tooltip="Move to..."
						size="icon-sm"
						disabled={disabled || count === 0}
					/>
				}
			/>
		</span>
	);
}

/** One card. */
export function BoardCard({
	card,
	view,
	showStatus = false,
	layout,
	preview = false,
}: {
	card: BoardCardData;
	view: BoardView;
	/** Shows the status of the card as a pill: the column holds several statuses. */
	showStatus?: boolean;
	/** The layout of the cards (`board.card`); absent = the usual card. */
	layout?: CardLayout | undefined;
	/** A card of the preview of the card editor: not draggable, its title is not a link. */
	preview?: boolean;
}): React.ReactElement {
	if (layout !== undefined) {
		return <LaidOutCard card={card} view={view} showStatus={showStatus} layout={layout} preview={preview} />;
	}
	const status = card.status ?? '';
	const busy = view.busy.has(card.id);
	const canDrag = !view.readOnly && !busy;
	const labels = card.labels ?? [];
	const tone = toneOf(card.tone);
	const priorityText = card.priorityText ?? card.priority;
	const headline = (
		<Tooltip content={card.headline} describe={false} fill>
			<a
				href={card.href}
				data-testid="kanban-card-title"
				data-lines={2}
				className="line-clamp-2 min-w-0 break-words text-content no-underline hover:underline"
			>
				{card.headline}
				</a>
		</Tooltip>
	);
	const idText =	<span className="shrink-0 font-mono text-xs text-muted">{card.taskKey}</span>;
	const move = view.readOnly ? null : (
		<MoveMenu card={card} from={status} columns={view.columns} disabled={busy} onMove={view.move} />
	);
	const statusPill =
		showStatus && status !== '' ? (
			<span
				data-testid="kanban-card-status"
				className={`inline-flex shrink-0 items-center ${PILL_RADIUS} px-2 text-xs font-medium ${TONE_PILL[tone]}`}
			>
				{status}
			</span>
		) : null;
	const priority =
		card.priority !== undefined && card.priority !== '' ? (
			<span
				className={`inline-flex shrink-0 items-center ${PILL_RADIUS} px-2 text-xs font-medium ${TONE_PILL[priorityTone(card.priority)]}`}
			>
				{priorityText}
			</span>
		) : null;

	return (
		<article
			data-testid="kanban-card"
			data-card-id={card.id}
			data-tone={tone}
			aria-label={`${card.taskKey} ${card.headline}`}
			aria-busy={busy || undefined}
			draggable={canDrag ? true : undefined}
			onDragStart={event => (canDrag ? view.startDrag(event, card, status) : event.preventDefault())}
			onDragEnd={() => view.endDrag()}
			className={`relative ${CONTROL_RADIUS} border border-border bg-surface py-2 pl-3 pr-2 text-sm shadow-sm ${canDrag ? 'cursor-grab' : ''} ${busy ? 'opacity-60' : ''}`}
		>
			<span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 rounded-l-md ${TONE_DOT[tone]}`} />
			<div className="flex flex-col gap-2">
				<div className={`flex items-start justify-between ${GAP_CONTROLS}`}>
					{idText}
					{move}
				</div>
				{headline}
				<div className={`flex flex-wrap items-center ${GAP_CONTROLS} text-xs`}>
					{statusPill}
					{priority}
					{card.type ? <span className="text-muted">{card.type}</span> : null}
					{card.assignee ? <span className="text-muted">{card.assignee}</span> : null}
						{card.claimedBy ? <ClaimChip name={card.claimedBy} /> : null}
				</div>
				{labels.length > 0 ? (
					<div className={`flex flex-wrap items-center ${GAP_CONTROLS} text-xs`}>
						{labels.slice(0, MAX_LABELS).map(label => (
							<span key={label} className={`${PILL_RADIUS} bg-muted-bg px-2 text-muted`}>
								{label}
							</span>
						))}
						{labels.length > MAX_LABELS ? (
							<span className="text-muted">{`+${labels.length - MAX_LABELS}`}</span>
						) : null}
					</div>
				) : null}
			</div>
		</article>
	);
}

/**
 * A card drawn with a layout: a top row (the id when it is the first field, and the "Move to" menu), the title clamped to the
 * number of lines, then the other fields in order. Only the fields of the layout show: no type, no labels.
 */
function LaidOutCard({
	card,
	view,
	showStatus,
	layout,
	preview,
}: {
	card: BoardCardData;
	view: BoardView;
	showStatus: boolean;
	layout: CardLayout;
	preview: boolean;
}): React.ReactElement {
	const status = card.status ?? '';
	const busy = view.busy.has(card.id);
	const canDrag = !preview && !view.readOnly && !busy;
	const tone = toneOf(card.tone);
	const leadsWithId = layout.fields[0]?.field === 'id';
	const rest = leadsWithId ? layout.fields.slice(1) : layout.fields;
	// A field the card has nothing for draws nothing.
	const nodes = rest
		.map(entry => ({ entry, rendered: renderCardField(entry, card, showStatus) }))
		.filter(item => item.rendered !== null);
	const lead = leadsWithId ? renderCardField(layout.fields[0]!, card, showStatus) : null;
	const move = view.readOnly ? null : (
		<MoveMenu card={card} from={status} columns={view.columns} disabled={busy || preview} onMove={view.move} />
	);
	return (
		<article
			data-testid={preview ? 'kanban-card-preview' : 'kanban-card'}
			data-card-id={card.id}
			data-tone={tone}
			aria-label={`${card.taskKey} ${card.headline}`}
			aria-busy={busy || undefined}
			draggable={canDrag ? true : undefined}
			onDragStart={event => (canDrag ? view.startDrag(event, card, status) : event.preventDefault())}
			onDragEnd={() => view.endDrag()}
			className={`relative ${CONTROL_RADIUS} border border-border bg-surface py-2 pl-3 pr-2 text-sm shadow-sm ${canDrag ? 'cursor-grab' : ''} ${busy ? 'opacity-60' : ''}`}
		>
			<span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 rounded-l-md ${TONE_DOT[tone]}`} />
			<div className="flex flex-col gap-2">
				{lead !== null || move !== null ? (
					<div className={`flex items-start justify-between ${GAP_CONTROLS}`}>
						{lead ?? <span />}
						{move}
					</div>
				) : null}
				<Tooltip content={card.headline} describe={false} fill>
					<a
						href={preview ? undefined : card.href}
						data-testid="kanban-card-title"
						data-lines={layout.titleLines}
						className={`${TITLE_CLAMP[layout.titleLines]} min-w-0 break-words text-content no-underline hover:underline`}
					>
						{card.headline}
						</a>
				</Tooltip>
				{nodes.length > 0 ? (
					<div data-testid="card-meta" className={`flex flex-wrap items-center ${GAP_CONTROLS} text-xs`}>
						{nodes.map(item => (
							<React.Fragment key={item.entry.field}>{item.rendered}</React.Fragment>
						))}
					</div>
				) : null}
			</div>
		</article>
	);
}
