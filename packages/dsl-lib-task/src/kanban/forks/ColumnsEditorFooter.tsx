/**
 * @fork
 * @upstream none
 * @lacks the footer of the columns editor dialog: add a column, reset to one column per status, cancel and save, with the reason a save is refused; dsl-ui has no such dialog actions
 * @considered Dialog, ButtonAction
 */
import { Plus } from 'lucide-react';
import React from 'react';
import { BUTTON_PRIMARY_CLASS, CONTROL_BORDER, CONTROL_H, CONTROL_RADIUS, FOCUS_RING, GAP_CONTROLS, ICON_SIZE, PILL_TEXT } from '../../ui/forks/tokens.js';

const SECONDARY_BUTTON_CLASS = `inline-flex ${CONTROL_H} items-center justify-center ${GAP_CONTROLS} ${CONTROL_RADIUS} ${CONTROL_BORDER} bg-surface px-3 ${PILL_TEXT} text-content hover:bg-muted-bg ${FOCUS_RING} disabled:cursor-not-allowed disabled:opacity-60`;

export interface ColumnsEditorFooterProps {
	busy: boolean;
	/** The board already has one column per status: nothing to reset. */
	isDefault: boolean;
	/** How many columns hold no status: a save is refused while there is one. */
	emptyCount: number;
	onAddColumn: () => void;
	onReset: () => void;
	/** The dialog's own close request (asks to discard when the draft changed). */
	onCancel: () => void;
	onSave: () => void;
}

/** The buttons of the columns editor. */
export function ColumnsEditorFooter({
	busy,
	isDefault,
	emptyCount,
	onAddColumn,
	onReset,
	onCancel,
	onSave,
}: ColumnsEditorFooterProps): React.ReactElement {
	return (
		<>
			<button type="button" onClick={onAddColumn} disabled={busy} className={SECONDARY_BUTTON_CLASS}>
				<Plus size={ICON_SIZE} aria-hidden="true" />
				Add column
			</button>
			<span className="flex-1" />
			<button
				type="button"
				onClick={onReset}
				disabled={busy || isDefault}
				title={
					isDefault
						? 'The board already has one column per status'
						: 'Back to one column per status'
				}
				className={SECONDARY_BUTTON_CLASS}
			>
				Reset to default
			</button>
			<button type="button" onClick={onCancel} disabled={busy} className={SECONDARY_BUTTON_CLASS}>
				Cancel
			</button>
			{emptyCount > 0 ? (
				<span id="columns-editor-save-why" className="sr-only">
					{`${emptyCount} ${emptyCount === 1 ? 'column has' : 'columns have'} no status: fill or delete ${emptyCount === 1 ? 'it' : 'them'} to save`}
				</span>
			) : null}
			<button
				type="button"
				onClick={onSave}
				disabled={busy || emptyCount > 0}
				aria-describedby={emptyCount > 0 ? 'columns-editor-save-why' : undefined}
				title={emptyCount > 0 ? 'A column with no status cannot be saved: fill or delete it' : undefined}
				className={BUTTON_PRIMARY_CLASS}
			>
				{busy ? 'Saving' : 'Save'}
			</button>
		</>
	);
}
