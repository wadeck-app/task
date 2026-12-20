/**
 * @fork
 * @upstream none
 * @lacks the draggable card of a kanban board with its "Move to" status menu; no dsl-ui card is draggable or has a status menu
 * @considered Card, ContextMenu, ListRow
 */
import { ArrowRightLeft } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { useDismiss } from '../../useDismiss.js';
import {
	CONTROL_RADIUS,
	CONTROL_SQUARE,
	FOCUS_RING,
	GAP_CONTROLS,
	ICON_SIZE,
	PILL_RADIUS,
} from '../../ui/forks/tokens.js';
import { TONE_DOT, TONE_PILL, toneOf } from '../../tones.js';
import type { BoardCardData, BoardColumnData } from '../boardModel.js';
import type { BoardView } from '../boardView.js';
import { renderCardField, TITLE_CLAMP } from './CardFields.js';
import type { CardLayout } from '../cardLayout.js';

const MAX_LABELS = 3;

function priorityTone(priority: string): 'danger' | 'warning' | 'neutral' {
	const key = priority.toLowerCase();
	return key === 'urgent' ? 'danger' : key === 'high' ? 'warning' : 'neutral';
}

const MENU_ITEM_CLASS = `flex w-full cursor-pointer items-center ${GAP_CONTROLS} ${CONTROL_RADIUS} border-0 bg-transparent px-2 py-1.5 text-left text-sm text-content hover:bg-muted-bg focus:bg-muted-bg focus:outline-none`;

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
	const [open, setOpen] = useState(false);
	const root = useRef<HTMLSpanElement>(null);
	const button = useRef<HTMLButtonElement>(null);
	const items = useRef<Array<HTMLButtonElement | null>>([]);
	const groups = columns
		.map(column => ({ column, targets: column.statuses.filter(status => status.name !== from) }))
		.filter(group => group.targets.length > 0);
	const count = groups.reduce((total, group) => total + group.targets.length, 0);

	useDismiss(root, open, () => setOpen(false));
	useEffect(() => {
		if (open) {
			items.current[0]?.focus();
		}
	}, [open]);

	const focusAt = (index: number): void => {
		items.current[((index % count) + count) % count]?.focus();
	};

	const onKeyDown = (event: React.KeyboardEvent): void => {
		const index = items.current.findIndex(item => item === document.activeElement);
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			focusAt(index + 1);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			focusAt(index - 1);
		} else if (event.key === 'Home') {
			event.preventDefault();
			focusAt(0);
		} else if (event.key === 'End') {
			event.preventDefault();
			focusAt(count - 1);
		} else if (event.key === 'Escape') {
			event.preventDefault();
			setOpen(false);
			button.current?.focus();
		} else if (event.key === 'Tab') {
			setOpen(false);
		}
	};

	let position = 0;
	return (
		// The 32 px button must not make the id row taller than its text: it overlaps the card padding instead (less space under the id).
		<span ref={root} className="relative -my-1.5 inline-flex shrink-0">
			<button
				ref={button}
				type="button"
				aria-label={`Move ${card.id} to another status`}
				aria-haspopup="menu"
				aria-expanded={open}
				title="Move to..."
				disabled={disabled || count === 0}
				onClick={() => setOpen(value => !value)}
				className={`inline-flex ${CONTROL_SQUARE} cursor-pointer items-center justify-center ${CONTROL_RADIUS} border-0 bg-transparent text-muted hover:bg-muted-bg hover:text-content ${FOCUS_RING} disabled:cursor-not-allowed disabled:opacity-40`}
			>
				<ArrowRightLeft size={ICON_SIZE} aria-hidden="true" />
			</button>
			{open ? (
				<ul
					role="menu"
					aria-label={`Move ${card.id} to`}
					onKeyDown={onKeyDown}
					className={`absolute right-0 top-full z-30 m-0 mt-1 max-h-[60vh] min-w-[10rem] list-none overflow-y-auto ${CONTROL_RADIUS} border border-border bg-surface p-1 shadow-lg`}
				>
					{groups.map(({ column, targets }) => (
						<React.Fragment key={column.key}>
							{showsHeading(column) ? (
								<li
									role="presentation"
									data-testid="kanban-move-group"
									className="px-2 pb-0.5 pt-1.5 text-xs font-semibold text-muted"
								>
									{column.label}
								</li>
							) : null}
							{targets.map(target => {
								const index = position++;
								return (
									<li key={target.name} role="none">
										<button
											ref={element => {
												items.current[index] = element;
											}}
											type="button"
											role="menuitem"
											tabIndex={-1}
											onClick={() => {
												setOpen(false);
												onMove(card.id, target.name);
											}}
											className={MENU_ITEM_CLASS}
										>
											<span
												aria-hidden="true"
												className={`inline-block h-2 w-2 shrink-0 ${PILL_RADIUS} ${TONE_DOT[toneOf(target.tone)]}`}
											/>
											{target.name}
										</button>
									</li>
								);
							})}
						</React.Fragment>
					))}
				</ul>
			) : null}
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
		<a
			href={card.href}
			title={card.headline}
			data-testid="kanban-card-title"
			data-lines={2}
			className="line-clamp-2 min-w-0 break-words text-content no-underline hover:underline"
		>
			{card.headline}
		</a>
	);
	const idText = <span className="shrink-0 font-mono text-xs text-muted">{card.id}</span>;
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
			aria-label={`${card.id} ${card.headline}`}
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
			aria-label={`${card.id} ${card.headline}`}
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
				<a
					href={preview ? undefined : card.href}
					title={card.headline}
					data-testid="kanban-card-title"
					data-lines={layout.titleLines}
					className={`${TITLE_CLAMP[layout.titleLines]} min-w-0 break-words text-content no-underline hover:underline`}
				>
					{card.headline}
				</a>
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
