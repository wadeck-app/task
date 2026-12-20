// What the columns and the cards of the board need from it (the view of the board). Types only.
import type React from 'react';
import type { BoardCardData, BoardColumnData } from './boardModel.js';
import type { CardLayout } from './cardLayout.js';

/** What the columns need from the board: the cards as shown, the move, the drag state. */
export interface BoardView {
	columns: BoardColumnData[];
	readOnly: boolean;
	/** Ids of the cards whose move is running. */
	busy: ReadonlySet<string>;
	/** Which status the dragged card is over, when it may be dropped there. */
	overStatus: string | null;
	/** The card being dragged and its current status; null when nothing is dragged (the drop areas show only then). */
	dragging: { id: string; from: string } | null;
	startDrag: (event: React.DragEvent, card: BoardCardData, from: string) => void;
	endDrag: () => void;
	/** Props that make an element the drop target of EXACTLY `status`. */
	zone: (status: string) => ZoneProps;
	move: (id: string, status: string) => void;
	/** Drawn at the end of the header row of a column (the sort control or badge of the column). */
	headerControl?: (column: BoardColumnData) => React.ReactNode;
	/** Drawn under the header of a column (the sort chips). */
	belowHeader?: (column: BoardColumnData) => React.ReactNode;
	/** The saved layout of the cards (`config.card`); absent = the usual card. */
	cardLayout?: CardLayout;
}

export interface ZoneProps {
	onDragOver: (event: React.DragEvent) => void;
	onDragLeave: (event: React.DragEvent) => void;
	onDrop: (event: React.DragEvent) => void;
	'data-drop-target'?: 'true';
}
