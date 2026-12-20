/**
 * @fork
 * @upstream none
 * @lacks the stack of notices above a kanban board (config problems, a refused move with its dismiss button); dsl-ui Notice has no action
 * @considered Notice
 */
import React from 'react';
import { Notice } from '@wadeck-app/dsl-ui';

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
				<button
					type="button"
					aria-label="Dismiss message"
					onClick={onDismissMove}
					className="h-8 shrink-0 cursor-pointer rounded-md border border-border bg-surface px-3 text-sm text-content hover:bg-muted-bg focus-visible:ring-2 focus-visible:ring-primary"
				>
					Dismiss
				</button>
			</div>
		);
	}
	trailing.forEach(addNote);
	return notes.length > 0 ? <div className="flex flex-col gap-2">{notes}</div> : null;
}
