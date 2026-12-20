import { useEffect, useMemo, useRef, useState } from 'react';
import { isAbort, postJson, problemText } from '../apiFetch.js';
import { isUnreadableAnswer } from '../actionProblem.js';
import type { ActionFailure, ActionRunner } from '../useAction.js';
import { applyMoves, statusOfCard } from './boardModel.js';
import type { BoardCardData, BoardColumnData, PendingMove } from './boardModel.js';
import type { BoardView, ZoneProps } from './boardView.js';
import type { LiveBoard } from './useLiveBoard.js';

/** True while the component using it is mounted (read it from async code before setting state). */
export function useMounted(): { current: boolean } {
	const mounted = useRef(true);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);
	return mounted;
}

/** Moves a card with a request of its own (no page action): resolves the failure, null when it worked. */
export async function moveByRequest(
	apiBase: string,
	movePath: string,
	projectParam: string,
	id: string,
	status: string
): Promise<ActionFailure | null> {
	const path = movePath.replace('{id}', encodeURIComponent(id));
	try {
		await postJson(path, { project: projectParam }, { status }, { apiBase });
		return null;
	} catch (error) {
		if (isAbort(error)) {
			return { kind: 'thrown', message: 'The request was cancelled' };
		}
		return { kind: 'answer', message: problemText(error) };
	}
}

export function moveFailureText(id: string, label: string, failure: ActionFailure | null): string {
	if (isUnreadableAnswer(failure)) {
		return `Task ${id} was not moved to "${label}". The server did not answer with JSON: the task backend or app-core is probably restarting or unreachable. It is back in its column; try again in a few seconds.`;
	}
	if (failure !== null && failure.message !== '') {
		return `Task ${id} was not moved to "${label}": ${failure.message}. It is back in its column.`;
	}
	return `Task ${id} was not moved to "${label}". The server gave no reason: check that the task module is running and open the task to see its state. It is back in its column.`;
}

export interface BoardMovesOptions {
	live: LiveBoard;
	mover: ActionRunner;
	mounted: { current: boolean };
	canMove: boolean;
	hasMoveAction: boolean;
	params: Record<string, unknown> | undefined;
	projectParam: string;
	idParam: string;
	movePath: string;
	apiBase: string | undefined;
	/** The base used when `apiBase` is not given. */
	defaultApiBase: () => string;
}

export interface BoardMoves {
	/** The columns with the pending moves applied. */
	shown: BoardColumnData[];
	moveNote: { text: string; short: boolean } | null;
	dismissMoveNote: () => void;
	/** The view of the board without `cardLayout` (the caller adds it). */
	view: BoardView;
}

/** Pending moves, the drag state and the drop zones of the board. */
export function useBoardMoves(options: BoardMovesOptions): BoardMoves {
	const { live, mover, mounted, canMove, hasMoveAction, params, projectParam, idParam, movePath } = options;
	const [moves, setMoves] = useState<Record<string, PendingMove>>({});
	const [moveNote, setMoveNote] = useState<{ text: string; short: boolean } | null>(null);
	const [overStatus, setOverStatus] = useState<string | null>(null);
	// The card being dragged: state (the drop areas appear while it is set) and a ref (the handlers read it without waiting for a render).
	const [dragState, setDragState] = useState<{ id: string; from: string } | null>(null);
	const movesRef = useRef(moves);
	movesRef.current = moves;
	const inFlight = useRef(new Set<string>());
	const dragging = useRef<{ id: string; from: string } | null>(null);
	const shown = useMemo(() => applyMoves(live.columns, moves), [live.columns, moves]);

	// The server spoke: a move that was waiting for it is confirmed, or it was not applied and the card goes back.
	useEffect(() => {
		if (live.generation === 0) {
			return;
		}
		const settled = Object.entries(movesRef.current).filter(([, move]) => move.settled);
		if (settled.length === 0) {
			return;
		}
		const notes: string[] = [];
		for (const [id, move] of settled) {
			const actual = statusOfCard(live.columns, id);
			if (actual !== undefined && actual !== move.to) {
				const label = (status: string): string => status;
				notes.push(
					`Task ${id} was sent to "${label(move.to)}" but the server still shows it in "${label(actual)}", so it was put back. Open the task to check its status, then try again.`
				);
			}
		}
		setMoves(current => {
			const next = { ...current };
			for (const [id] of settled) {
				delete next[id];
			}
			return next;
		});
		if (notes.length > 0) {
			setMoveNote({ text: notes.join(' '), short: false });
		}
	}, [live.generation, live.columns]);

	const move = async (id: string, status: string): Promise<void> => {
		if (!canMove || inFlight.current.has(id)) {
			return;
		}
		const from = statusOfCard(shown, id);
		if (from === undefined || from === status) {
			return;
		}
		const labelOf = (s: string): string => s;
		inFlight.current.add(id);
		setMoveNote(null);
		setMoves(current => ({ ...current, [id]: { to: status, settled: false } }));
		let failure: ActionFailure | null;
		if (hasMoveAction) {
			const ok = await mover.run({ ...(params ?? {}), projectParam, [idParam]: id, status }, { status });
			failure = ok ? null : (mover.lastFailure() ?? { kind: 'answer', message: '' });
		} else {
			failure = await moveByRequest(
				options.apiBase ?? options.defaultApiBase(),
				movePath,
				projectParam,
				id,
				status
			);
		}
		inFlight.current.delete(id);
		if (!mounted.current) {
			return;
		}
		if (failure !== null) {
			setMoves(current => {
				const next = { ...current };
				delete next[id];
				return next;
			});
			// With a page action the page shows the reason itself (one place); the board only marks that the card went back.
			setMoveNote(
				hasMoveAction
					? {
							text: `Move of ${id} to "${labelOf(status)}" failed: the card went back. The page shows the reason.`,
							short: true,
						}
					: { text: moveFailureText(id, labelOf(status), failure), short: false }
			);
			return;
		}
		setMoves(current => ({ ...current, [id]: { to: status, settled: true } }));
		await live.refetch(true);
	};

	const view: BoardView = {
		columns: shown,
		readOnly: !canMove,
		busy: new Set(
			Object.entries(moves)
				.filter(([, m]) => !m.settled)
				.map(([id]) => id)
		),
		overStatus,
		dragging: dragState,
		startDrag: (event, card: BoardCardData, from) => {
			dragging.current = { id: card.id, from };
			setDragState({ id: card.id, from });
			live.holdRef.current = true;
			if (event.dataTransfer) {
				event.dataTransfer.setData('text/plain', card.id);
				event.dataTransfer.effectAllowed = 'move';
			}
		},
		endDrag: () => {
			dragging.current = null;
			setDragState(null);
			setOverStatus(null);
			live.release();
		},
		zone: (status): ZoneProps => ({
			onDragOver: event => {
				const drag = dragging.current;
				if (!drag || drag.from === status || !canMove) {
					return;
				}
				event.preventDefault();
				// A band is the target of its status alone.
				event.stopPropagation();
				if (event.dataTransfer) {
					event.dataTransfer.dropEffect = 'move';
				}
				setOverStatus(status);
			},
			onDragLeave: event => {
				const next = event.relatedTarget;
				if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
					setOverStatus(current => (current === status ? null : current));
				}
			},
			onDrop: event => {
				const drag = dragging.current;
				if (!drag || drag.from === status || !canMove) {
					return;
				}
				event.preventDefault();
				event.stopPropagation();
				// The dragged card is drawn in its new column at once, so its element goes away and may never get `dragend`.
				view.endDrag();
				void move(drag.id, status);
			},
			...(overStatus === status ? ({ 'data-drop-target': 'true' } as const) : {}),
		}),
		move: (id, status) => void move(id, status),
	};

	return { shown, moveNote, dismissMoveNote: () => setMoveNote(null), view };
}
