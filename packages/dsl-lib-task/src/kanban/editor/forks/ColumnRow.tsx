/**
 * @fork
 * @upstream none
 * @lacks one editable column of the board columns editor: drag handle, name, move and delete buttons, its status chips, a hidden-status adder and its sort; no dsl-ui editor of an ordered list with groups
 * @considered FieldText, FieldSelect, CompactSelect, IconButton, Tooltip
 */
import { ArrowDown, ArrowUp, GripVertical, Trash2 } from 'lucide-react';
import React from 'react';
import { CompactSelect, FieldText, IconButton, Tooltip } from '@wadeck-app/dsl-ui';
import { CONTROL_BORDER, CONTROL_RADIUS, GAP_CONTROLS, ICON_SIZE } from '../../../ui/forks/tokens.js';
import { SORT_OPTIONS } from '../../boardModel.js';
import { shownName } from '../../columnsDraft.js';
import type { DraftColumn } from '../../columnsDraft.js';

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
				<Tooltip content="Drag to reorder" describe={false}>
					<span
						draggable
						role="img"
						aria-label={`Drag to reorder column ${column.name}`}
						data-testid="columns-editor-handle"
						onDragStart={onHandleDragStart}
						onDragEnd={onHandleDragEnd}
						className="inline-flex h-8 w-6 shrink-0 cursor-grab items-center justify-center text-muted"
					>
						<GripVertical size={ICON_SIZE} aria-hidden="true" />
					</span>
				</Tooltip>
				<div className="min-w-[9rem] flex-1">
					<FieldText
						label={`Name of column ${index + 1}`}
						hideLabel
						size="sm"
						ref={nameRef}
						value={column.name}
						onChange={onRename}
					/>
				</div>
				<IconButton
					icon={<ArrowUp size={ICON_SIZE} aria-hidden="true" />}
					variant="secondary"
					size="icon-sm"
					aria-label={`Move column ${column.name} up`}
					tooltip="Move up"
					disabled={busy || index === 0}
					onClick={() => onMove(-1)}
				/>
				<IconButton
					icon={<ArrowDown size={ICON_SIZE} aria-hidden="true" />}
					variant="secondary"
					size="icon-sm"
					aria-label={`Move column ${column.name} down`}
					tooltip="Move down"
					disabled={busy || index === count - 1}
					onClick={() => onMove(1)}
				/>
				<IconButton
					icon={<Trash2 size={ICON_SIZE} aria-hidden="true" />}
					variant="secondary"
					size="icon-sm"
					aria-label={`Delete column ${column.name}`}
					tooltip="Delete column (its statuses are hidden)"
					disabled={busy}
					onClick={onRemove}
				/>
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
					<CompactSelect
						size="sm"
						ariaLabel={`Add a status to column ${column.name}`}
						value=""
						placeholder="Add status"
						disabled={busy}
						options={hidden.map(status => ({ value: status, label: status }))}
						onChange={value => {
							if (value !== '') {
								onAddStatus(value);
							}
						}}
					/>
				) : null}
			</div>
			<div className={`flex flex-wrap items-center ${GAP_CONTROLS} text-xs text-muted`}>
				<label className={`flex flex-wrap items-center ${GAP_CONTROLS}`}>
					<span className="font-medium">Sort cards</span>
					<CompactSelect
						size="sm"
						ariaLabel={`Sort of column ${column.name}`}
						value={column.sort ?? ''}
						disabled={busy}
						options={[...SORT_OPTIONS]}
						onChange={onSort}
					/>
				</label>
			</div>
		</li>
	);
}
