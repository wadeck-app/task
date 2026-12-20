/**
 * @fork
 * @upstream none
 * @lacks one editable column of the board columns editor: drag handle, name, move and delete buttons, its status chips, a hidden-status adder and its sort; no dsl-ui editor of an ordered list with groups
 * @considered FieldText, FieldSelect, IconButton
 */
import { ArrowDown, ArrowUp, GripVertical, Trash2 } from 'lucide-react';
import React from 'react';
import {
	CONTROL_BORDER,
	CONTROL_RADIUS,
	FIELD_CLASS,
	GAP_CONTROLS,
	ICON_BUTTON_CLASS,
	ICON_SIZE,
} from '../../ui/forks/tokens.js';
import { SORT_OPTIONS } from '../boardModel.js';
import { shownName } from '../columnsDraft.js';
import type { DraftColumn } from '../columnsDraft.js';

export interface ColumnRowProps {
	column: DraftColumn;
	/** Its place among the `count` columns of the draft. */
	index: number;
	count: number;
	/** The statuses that are in no column (offered by "Add status"). */
	hidden: readonly string[];
	busy: boolean;
	/** The drag events that make the row accept a dragged chip or column, and the class that shows it is the target. */
	dropProps: React.HTMLAttributes<HTMLElement>;
	highlightClass: string;
	/** The chips of the column, drawn by the editor (they share its drag state). */
	chips: React.ReactNode;
	/** Ref of the name input: the editor puts the focus on a new column through it. */
	nameRef: React.RefCallback<HTMLInputElement>;
	onRename: (name: string) => void;
	onMove: (delta: -1 | 1) => void;
	onRemove: () => void;
	onSort: (value: string) => void;
	onAddStatus: (status: string) => void;
	onHandleDragStart: (event: React.DragEvent) => void;
	onHandleDragEnd: () => void;
}

/** One column of the columns editor. */
export function ColumnRow({
	column,
	index,
	count,
	hidden,
	busy,
	dropProps,
	highlightClass,
	chips,
	nameRef,
	onRename,
	onMove,
	onRemove,
	onSort,
	onAddStatus,
	onHandleDragStart,
	onHandleDragEnd,
}: ColumnRowProps): React.ReactElement {
	return (
		<li
			data-testid="columns-editor-column"
			{...(column.statuses.length === 0 ? { 'data-empty': 'true' } : {})}
			{...dropProps}
			className={`flex flex-col ${GAP_CONTROLS} ${CONTROL_RADIUS} ${CONTROL_BORDER} p-2 ${column.statuses.length === 0 ? 'border-warning-text bg-warning-bg' : ''} ${highlightClass}`}
		>
			<div className={`flex flex-wrap items-center ${GAP_CONTROLS}`}>
				<span
					draggable
					role="img"
					aria-label={`Drag to reorder column ${column.name}`}
					title="Drag to reorder"
					data-testid="columns-editor-handle"
					onDragStart={onHandleDragStart}
					onDragEnd={onHandleDragEnd}
					className="inline-flex h-8 w-6 shrink-0 cursor-grab items-center justify-center text-muted"
				>
					<GripVertical size={ICON_SIZE} aria-hidden="true" />
				</span>
				<input
					type="text"
					value={column.name}
					aria-label={`Name of column ${index + 1}`}
					ref={nameRef}
					onChange={event => onRename(event.target.value)}
					className={`${FIELD_CLASS} min-w-[9rem] flex-1`}
				/>
				<button
					type="button"
					aria-label={`Move column ${column.name} up`}
					title="Move up"
					disabled={busy || index === 0}
					onClick={() => onMove(-1)}
					className={ICON_BUTTON_CLASS}
				>
					<ArrowUp size={ICON_SIZE} aria-hidden="true" />
				</button>
				<button
					type="button"
					aria-label={`Move column ${column.name} down`}
					title="Move down"
					disabled={busy || index === count - 1}
					onClick={() => onMove(1)}
					className={ICON_BUTTON_CLASS}
				>
					<ArrowDown size={ICON_SIZE} aria-hidden="true" />
				</button>
				<button
					type="button"
					aria-label={`Delete column ${column.name}`}
					title="Delete column (its statuses are hidden)"
					disabled={busy}
					onClick={onRemove}
					className={ICON_BUTTON_CLASS}
				>
					<Trash2 size={ICON_SIZE} aria-hidden="true" />
				</button>
			</div>
			<div className={`flex flex-wrap items-center ${GAP_CONTROLS}`}>
				{column.statuses.length === 0 ? (
					<span
						data-testid="columns-editor-column-empty"
						className="text-xs font-medium text-content"
					>
						No status yet: drag one here or pick this column in a status list.
					</span>
				) : (
					<span
						role="list"
						aria-label={`Statuses of column ${shownName(column.name)}, in board order`}
						className={`flex min-w-0 max-w-full flex-wrap items-center ${GAP_CONTROLS}`}
					>
						{chips}
					</span>
				)}
				{hidden.length > 0 ? (
					<select
						aria-label={`Add a status to column ${column.name}`}
						value=""
						disabled={busy}
						onChange={event => {
							if (event.target.value !== '') {
								onAddStatus(event.target.value);
							}
						}}
						className={`${FIELD_CLASS} min-w-0 max-w-[10rem] cursor-pointer text-xs`}
					>
						<option value="">Add status</option>
						{hidden.map(status => (
							<option key={status} value={status}>
								{status}
							</option>
						))}
					</select>
				) : null}
			</div>
			<div className={`flex flex-wrap items-center ${GAP_CONTROLS} text-xs text-muted`}>
				<label className={`flex flex-wrap items-center ${GAP_CONTROLS}`}>
					<span className="font-medium">Sort cards</span>
					<select
						aria-label={`Sort of column ${column.name}`}
						value={column.sort ?? ''}
						disabled={busy}
						onChange={event => onSort(event.target.value)}
						className={`${FIELD_CLASS} min-w-0 max-w-full`}
					>
						{SORT_OPTIONS.map(option => (
							<option key={option.value} value={option.value}>
								{option.label}
							</option>
						))}
					</select>
				</label>
			</div>
		</li>
	);
}
