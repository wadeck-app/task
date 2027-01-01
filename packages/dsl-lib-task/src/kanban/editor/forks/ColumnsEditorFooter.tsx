/**
 * @fork
 * @upstream none
 * @lacks the footer of the columns editor dialog: add a column, reset to one column per status, cancel and save, with the reason a save is refused; dsl-ui has no such dialog actions
 * @considered Dialog, ButtonAction, Tooltip
 */
import { Plus } from 'lucide-react';
import React from 'react';
import { ButtonAction, Tooltip } from '@wadeck-app/dsl-ui';
import { ICON_SIZE } from '../../../ui/forks/tokens.js';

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
			<ButtonAction
				label="Add column"
				variant="secondary"
				size="sm"
				icon={<Plus size={ICON_SIZE} aria-hidden="true" />}
				onClick={onAddColumn}
				disabled={busy}
			/>
			<span className="flex-1" />
			<Tooltip content={isDefault ? 'The board already has one column per status' : 'Back to one column per status'}>
				<ButtonAction label="Reset to default" variant="secondary" size="sm" onClick={onReset} disabled={busy || isDefault} />
			</Tooltip>
			<ButtonAction label="Cancel" variant="secondary" size="sm" onClick={onCancel} disabled={busy} />
			{emptyCount > 0 ? (
				<span id="columns-editor-save-why" className="sr-only">
					{`${emptyCount} ${emptyCount === 1 ? 'column has' : 'columns have'} no status: fill or delete ${emptyCount === 1 ? 'it' : 'them'} to save`}
				</span>
			) : null}
			{/* The sr-only text above already describes the button: the tooltip must not describe it a second time. */}
			<Tooltip
				content={emptyCount > 0 ? 'A column with no status cannot be saved: fill or delete it' : undefined}
				describe={false}
			>
				<ButtonAction
					label={busy ? 'Saving' : 'Save'}
					size="sm"
					onClick={onSave}
					disabled={busy || emptyCount > 0}
					aria-describedby={emptyCount > 0 ? 'columns-editor-save-why' : undefined}
				/>
			</Tooltip>
		</>
	);
}
