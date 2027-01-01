/**
 * @fork
 * @upstream none
 * @lacks a draggable chip for a status with move earlier/later buttons, a column select and an insert bar; no dsl-ui chip is draggable or reorders itself
 * @considered ChipButton, IconButton, CompactSelect
 */
import { ChevronLeft, ChevronRight } from 'lucide-react';
import React from 'react';
import { CompactSelect, IconButton } from '@wadeck-app/dsl-ui';
import { TONE_DOT, toneOf } from '../../../shared/tones.js';
import {
	CONTROL_BORDER,
	CONTROL_TEXT,
	FOCUS_RING,
	GAP_CONTROLS,
	ICON_SIZE,
	PILL_RADIUS,
} from '../../../ui/forks/tokens.js';
import type { BoardStatusData } from '../../boardModel.js';
import { HIDE, shownName } from '../../columnsDraft.js';
import type { DraftColumn } from '../../columnsDraft.js';

export interface StatusChipProps {
	status: string;
	/** The column the chip is drawn in, its place in it and every column of the draft (for the select). */
	column: DraftColumn;
	index: number;
	columns: readonly DraftColumn[];
	info: BoardStatusData | undefined;
	busy: boolean;
	/** The chip was just moved: ringed for a moment. */
	landed: boolean;
	/** Where the accent bar of a drag shows on this chip, when it does. */
	bar: 'before' | 'after' | null;
	onShift: (delta: -1 | 1, label: string | null) => void;
	onAssign: (target: number | typeof HIDE) => void;
	onDragStart: (event: React.DragEvent) => void;
	onDragOver: (event: React.DragEvent) => void;
	onDragEnd: () => void;
}

/** One status chip of the columns editor: draggable, keyboard movable (Left and Right), with a select to put it in another column. */
export function StatusChip({
	status,
	column,
	index,
	columns,
	info,
	busy,
	landed,
	bar,
	onShift,
	onAssign,
	onDragStart,
	onDragOver,
	onDragEnd,
}: StatusChipProps): React.ReactElement {
	const last = column.statuses.length - 1;
	const earlier = `Move ${status} earlier in ${shownName(column.name)}`;
	const later = `Move ${status} later in ${shownName(column.name)}`;
	return (
	<span
		key={status}
		role="listitem"
		tabIndex={0}
		aria-label={`${status}, position ${index + 1} of ${column.statuses.length}`}
		aria-keyshortcuts="ArrowLeft ArrowRight"
		data-testid={`columns-editor-chip-${status}`}
		{...(landed ? { 'data-recent': 'true' } : {})}
		draggable
		onKeyDown={event => {
			// Only the chip itself: the arrows of its select move inside the select.
			if (event.target !== event.currentTarget) {
				return;
			}
			if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
				event.preventDefault();
				onShift(event.key === 'ArrowLeft' ? -1 : 1, null);
			}
		}}
		onDragStart={onDragStart}
		onDragEnd={onDragEnd}
		onDragOver={onDragOver}
		className={`relative inline-flex min-h-8 min-w-0 max-w-full cursor-grab max-sm:flex-wrap items-center max-sm:py-0.5 sm:h-8 ${GAP_CONTROLS} ${PILL_RADIUS} ${CONTROL_BORDER} bg-surface pl-3 pr-1 ${CONTROL_TEXT} text-content ${FOCUS_RING} ${landed ? 'ring-2 ring-primary' : ''}`}
	>
		{bar !== null ? (
			<span
				aria-hidden="true"
				data-testid="columns-editor-insert"
				data-side={bar}
				className={`pointer-events-none absolute inset-y-0 ${bar === 'before' ? '-left-1.5' : '-right-1.5'} w-1 ${PILL_RADIUS} bg-primary`}
			/>
		) : null}
		<span
			aria-hidden="true"
			className={`inline-block h-2 w-2 shrink-0 ${PILL_RADIUS} ${TONE_DOT[toneOf(info?.tone)]}`}
		/>
		<span className="min-w-0 max-sm:flex-1 truncate">{status}</span>
		<IconButton
			icon={<ChevronLeft size={ICON_SIZE} aria-hidden="true" />}
			size="icon-xs"
			aria-label={earlier}
			tooltip="Move earlier"
			disabled={busy || index === 0}
			onClick={() => onShift(-1, earlier)}
		/>
		<IconButton
			icon={<ChevronRight size={ICON_SIZE} aria-hidden="true" />}
			size="icon-xs"
			aria-label={later}
			tooltip="Move later"
			disabled={busy || index === last}
			onClick={() => onShift(1, later)}
		/>
		<CompactSelect
			size="sm"
			ariaLabel={`Column of status ${status}`}
			value={String(column.id)}
			options={[
				...columns.map(entry => ({ value: String(entry.id), label: shownName(entry.name) })),
				{ value: HIDE, label: 'Hide (no column)' },
			]}
			onChange={value => onAssign(value === HIDE ? HIDE : Number(value))}
		/>
	</span>
	);
}
