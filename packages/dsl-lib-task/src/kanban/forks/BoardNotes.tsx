/**
 * @fork
 * @upstream none
 * @lacks the stack of notices above a kanban board (config problems, a refused move with its dismiss button); dsl-ui Notice has no action
 * @considered Notice, ButtonAction
 */
import React from 'react';
import { ButtonAction, Notice } from '@wadeck-app/dsl-ui';

export interface BoardNote {
	key: string;
	label: string | null;
	tone: 'danger' | 'warning';
}

export interface BoardNotesProps {
	/** Notes shown before the move note. */
	leading: BoardNote[];
	moveNote: { text: string; short: boolean } | null;
	onDismissMove: () => void;
	/** Notes shown after the move note. */
	trailing: BoardNote[];
}

/** The notes above the board; nothing at all when there are none. */
export function BoardNotes({ leading, moveNote, onDismissMove, trailing }: BoardNotesProps): React.ReactElement | null {
	const notes: React.ReactElement[] = [];
	const addNote = (note: BoardNote): void => {
		if (note.label) {
			notes.push(<Notice key={note.key} variant={note.tone} label={note.label} />);
		}
	};
	leading.forEach(addNote);
	if (moveNote !== null && moveNote.short) {
		notes.push(
			<p key="move" role="status" data-testid="kanban-move-failed" className="m-0 text-xs text-muted">
				{moveNote.text}
			</p>
		);
	} else if (moveNote !== null) {
		// Stays until the next move starts or the user dismisses it.
		notes.push(
			<div key="move" className="flex items-start gap-2">
				<div className="min-w-0 flex-1">
					<Notice variant="danger" label={moveNote.text} />
				</div>
				<ButtonAction variant="secondary" size="sm" label="Dismiss" ariaLabel="Dismiss message" onClick={onDismissMove} />
			</div>
		);
	}
	trailing.forEach(addNote);
	return notes.length > 0 ? <div className="flex flex-col gap-2">{notes}</div> : null;
}
