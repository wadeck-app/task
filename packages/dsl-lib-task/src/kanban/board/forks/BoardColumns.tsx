/**
 * @fork
 * @upstream none
 * @lacks the columns of a board side by side, scrolling sideways when they do not fit; no dsl-ui column layout
 * @considered HorizontalStack, ScrollArea
 */
import React, { useEffect, useRef, useState } from 'react';
import { GAP_BLOCKS } from '../../../ui/forks/tokens.js';
import { toneOf } from '../../../shared/tones.js';
import { useRemainingHeight } from '../../scrollMode.js';
import type { ScrollMode } from '../../scrollMode.js';
import { CardList, ColumnHeader, DropAreas, EmptyColumn } from './BoardParts.js';
import type { BoardView } from './BoardParts.js';
import type { BoardColumnData } from '../../boardModel.js';

/**
 * Mode A (`columns`): the board has a fixed height, so the cards of a column scroll INSIDE the column and its header is never
 * pushed out of the window. Mode B (`page`): the column grows to its cards, the page scrolls, nothing in the board does.
 */
const CARDS_SCROLL_CLASS: Record<ScrollMode, string> = {
	columns: 'min-h-[3rem] flex-1 overflow-y-auto pr-1',
	page: 'min-h-[3rem]',
};

/**
 * The strip the columns live in: never wider than its container, it scrolls sideways when the columns at their least
 * width do not fit, and says so (a scrollbar can be an overlay that stays invisible until used). In mode A the frame
 * (hint and strip) is as tall as what is left of the viewport.
 */
function ScrollStrip({ mode, children }: { mode: ScrollMode; children: React.ReactNode }): React.ReactElement {
	const strip = useRef<HTMLDivElement>(null);
	const frame = useRef<HTMLDivElement>(null);
	const height = useRemainingHeight(frame, mode === 'columns');
	const [overflowing, setOverflowing] = useState(false);
	useEffect(() => {
		const element = strip.current;
		if (element === null) {
			return undefined;
		}
		const measure = (): void => setOverflowing(element.scrollWidth > element.clientWidth + 1);
		measure();
		if (typeof ResizeObserver === 'undefined') {
			return undefined;
		}
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => observer.disconnect();
	});
	return (
		<div
			ref={frame}
			data-testid="kanban-frame"
			data-scroll-mode={mode}
			style={height === null ? undefined : { height }}
			className="flex min-w-0 max-w-full flex-col gap-1"
		>
			{overflowing ? (
				<p data-testid="kanban-scroll-hint" className="m-0 text-xs text-muted">
					More columns to the right: scroll sideways.
				</p>
			) : null}
			<div
				ref={strip}
				data-testid="kanban-strip"
				className={`min-w-0 max-w-full overflow-x-auto pb-2 ${mode === 'columns' ? 'min-h-0 flex-1' : ''}`}
			>
				{children}
			</div>
		</div>
	);
}

/**
 * One column: header, then its body (the cards or the quiet "No tasks"). While a card is dragged the body takes the rest of
 * the column's height (the columns stretch to the tallest one), its cards are dimmed and the drop bands cover it.
 */
function Column({
	column,
	view,
	mode,
}: {
	column: BoardColumnData;
	view: BoardView;
	mode: ScrollMode;
}): React.ReactElement {
	const only = column.statuses.length === 1 ? column.statuses[0]!.name : undefined;
	const dragging = view.dragging !== null;
	return (
		<section
			data-testid={`kanban-column-${column.key}`}
			data-status={only ?? column.key}
			data-terminal={column.terminal ? 'true' : 'false'}
			data-tone={toneOf(column.tone)}
			aria-label={column.label}
			className={`flex min-w-[13rem] flex-1 flex-col gap-2 p-1 ${mode === 'columns' ? 'min-h-0' : ''}`}
		>
			<ColumnHeader column={column} control={view.headerControl?.(column)} />
			{view.belowHeader?.(column)}
			<div
				data-testid="kanban-column-body"
				className={`relative flex flex-1 flex-col ${dragging ? 'min-h-[8rem]' : 'min-h-0'}`}
			>
				<div
					data-testid="kanban-column-cards"
					className={`flex flex-col gap-2 ${CARDS_SCROLL_CLASS[mode]} ${dragging ? 'opacity-40' : ''}`}
				>
					{column.cards.length === 0 ? (
						<EmptyColumn />
					) : (
						<CardList column={column} view={view} showStatus={column.statuses.length > 1} />
					)}
				</div>
				<DropAreas statuses={column.statuses} view={view} />
			</div>
		</section>
	);
}

/** The board: the columns side by side, scrolling sideways when they do not fit; `mode` says what scrolls vertically. */
export function BoardColumns({ view, mode }: { view: BoardView; mode: ScrollMode }): React.ReactElement {
	// @formatter:off
	const align = mode === 'columns' ? 'h-full items-stretch' : view.dragging === null ? 'items-start' : 'items-stretch';
	// @formatter:on
	return (
		<ScrollStrip mode={mode}>
			<div className={`flex ${align} ${GAP_BLOCKS}`}>
				{view.columns.map(column => (
					<Column key={column.key} column={column} view={view} mode={mode} />
				))}
			</div>
		</ScrollStrip>
	);
}
