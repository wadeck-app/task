/**
 * @fork
 * @upstream none
 * @lacks the cards, column headers, drop bands and Move to menu of a kanban board; no dsl-ui card is draggable or has a status menu
 * @considered Card, ContextMenu, ListRow
 */
import React from 'react';
import { CONTROL_RADIUS, GAP_CONTROLS, PILL_RADIUS } from '../../ui/forks/tokens.js';
import { hashIndex, TONE_DOT, TONE_PILL, TONES, toneOf } from '../../tones.js';
import type { Tone } from '../../tones.js';
import { cardsInStatusOrder } from '../boardModel.js';
import type { BoardColumnData, BoardStatusData } from '../boardModel.js';
import { BoardCard } from './BoardCard.js';
import type { BoardView } from '../boardView.js';

export { BoardCard, MoveMenu } from './BoardCard.js';
export type { BoardView, ZoneProps } from '../boardView.js';

/** The header of a column: label, count and the hidden count; a terminal column is tinted by its tone. `control` ends the row. */
export function ColumnHeader({
	column,
	count,
	control,
}: {
	column: BoardColumnData;
	count?: number;
	control?: React.ReactNode;
}): React.ReactElement {
	const tone = toneOf(column.tone);
	const hidden = column.hiddenCount ?? 0;
	return (
		<header
			className={`flex items-center ${GAP_CONTROLS} ${CONTROL_RADIUS} px-2 py-1.5 text-sm font-semibold ${column.terminal ? TONE_PILL[tone] : 'bg-muted-bg text-content'}`}
		>
			<span aria-hidden="true" className={`inline-block h-2 w-2 shrink-0 ${PILL_RADIUS} ${TONE_DOT[tone]}`} />
			<span className="min-w-0 flex-1 truncate">{column.label}</span>
			<span data-testid="kanban-count" className="shrink-0 text-xs font-medium">
				{count ?? column.count}
			</span>
			{hidden > 0 ? <span className="shrink-0 text-xs font-normal">{`+${hidden} hidden`}</span> : null}
			{control}
		</header>
	);
}

export const EMPTY_COLUMN_TEXT = 'No tasks';

export function EmptyColumn(): React.ReactElement {
	return <p className="m-0 px-2 py-3 text-center text-xs text-muted">{EMPTY_COLUMN_TEXT}</p>;
}

/**
 * The drop areas of a column, shown while a card is dragged (Jira): an overlay over the WHOLE body of the column, split in
 * bands of equal height, one per status the column holds, in the order of the column (a one-status column = one band over
 * the whole body). Each band is labelled with the status and its tone dot; the cards stay drawn, dimmed, behind the bands.
 * Dropping on a band sets EXACTLY that status. The band of the status the card is in is marked and takes no drop.
 */
export function DropAreas({
	statuses,
	view,
}: {
	statuses: BoardStatusData[];
	view: BoardView;
}): React.ReactElement | null {
	const drag = view.dragging;
	if (drag === null) {
		return null;
	}
	return (
		<div data-testid="kanban-drop-areas" className="absolute inset-0 z-10 flex flex-col gap-1">
			{statuses.map(status => {
				const current = status.name === drag.from;
				const zone = view.zone(status.name);
				const over = zone['data-drop-target'] === 'true';
				const tone = toneOf(status.tone);
				return (
					<div
						key={status.name}
						data-testid={`kanban-drop-area-${status.name}`}
						data-status={status.name}
						data-tone={tone}
						data-current={current ? 'true' : undefined}
						aria-label={
							current ? `${status.name} (current status)` : `Drop here to set status ${status.name}`
						}
						{...zone}
						className={`flex min-h-0 min-w-0 flex-1 basis-0 flex-col items-stretch ${CONTROL_RADIUS} border-2 border-dashed p-1 text-xs font-medium ${current ? 'border-border text-muted' : over ? 'border-primary bg-primary-light text-content ring-2 ring-primary' : 'border-primary text-content'}`}
					>
						<span
							className={`inline-flex min-w-0 max-w-full items-center self-start ${GAP_CONTROLS} ${PILL_RADIUS} border border-border bg-surface px-2 py-0.5 shadow-sm`}
						>
							<span
								aria-hidden="true"
								data-testid="kanban-band-dot"
								className={`inline-block h-2 w-2 shrink-0 ${PILL_RADIUS} ${TONE_DOT[tone]}`}
							/>
							<span className="min-w-0 truncate">{status.name}</span>
							{current ? <span className="shrink-0 font-normal">current</span> : null}
						</span>
					</div>
				);
			})}
		</div>
	);
}

/** The tone of a group: the tone of its status for a column sorted by status, else a stable tone picked from its name. */
export function groupTone(column: BoardColumnData, group: string): Tone {
	if (column.sort === 'status') {
		const status = column.statuses.find(entry => entry.name === group);
		if (status !== undefined) {
			return toneOf(status.tone);
		}
	}
	return TONES[hashIndex(group, TONES.length)]!;
}

/** What a screen reader hears for a group: its name and the number of its cards in the column. */
export function groupLabel(group: string, count: number): string {
	return `${group}, ${count} ${count === 1 ? 'card' : 'cards'}`;
}

/** The line that opens a group of cards: a thin rule on both sides of the group name, the name in a pill tinted by the group tone. */
export function GroupSeparator({
	group,
	count,
	tone,
}: {
	group: string;
	count: number;
	tone: Tone;
}): React.ReactElement {
	return (
		<div
			role="separator"
			aria-label={groupLabel(group, count)}
			data-testid="kanban-group-separator"
			data-tone={tone}
			className={`flex items-center ${GAP_CONTROLS} pt-1`}
		>
			<span aria-hidden="true" className="h-px min-w-[1rem] flex-1 bg-border" />
			<span
				className={`inline-block min-w-0 max-w-[70%] truncate ${PILL_RADIUS} px-2 text-xs font-medium ${TONE_PILL[tone]}`}
			>
				{group}
			</span>
			<span aria-hidden="true" className="h-px min-w-[1rem] flex-1 bg-border" />
		</div>
	);
}

/**
 * The cards of a column, in the order of the answer; a column sorted by status follows the order of its statuses. When the
 * cards carry a `group` (a sort that forms groups), every run of cards of one group, the first one included, opens with a
 * {@link GroupSeparator}. Cards without a group are drawn as they are.
 */
export function CardList({
	column,
	view,
	showStatus = false,
}: {
	column: BoardColumnData;
	view: BoardView;
	showStatus?: boolean;
}): React.ReactElement {
	const cards = column.sort === 'status' ? cardsInStatusOrder(column) : column.cards;
	const counts = new Map<string, number>();
	for (const card of cards) {
		if (card.group !== undefined) {
			counts.set(card.group, (counts.get(card.group) ?? 0) + 1);
		}
	}
	const items: React.ReactElement[] = [];
	let previous: string | undefined;
	cards.forEach((card, index) => {
		// A new run of a group (the first card of the column included) opens with its separator.
		if (card.group !== undefined && (index === 0 || card.group !== previous)) {
			items.push(
				<GroupSeparator
					key={`group-${index}-${card.group}`}
					group={card.group}
					count={counts.get(card.group) ?? 0}
					tone={groupTone(column, card.group)}
				/>
			);
		}
		previous = card.group;
		items.push(<BoardCard key={card.id} card={card} view={view} showStatus={showStatus} layout={view.cardLayout} />);
	});
	return <>{items}</>;
}
