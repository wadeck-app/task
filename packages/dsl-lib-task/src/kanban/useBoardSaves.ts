import { useState } from 'react';
import { getTaskApi, problemText } from '../taskApi.js';
import type { ActionRunner } from '../useAction.js';
import type { BoardConfigBody } from './boardModel.js';
import type { CardBody } from './cardLayout.js';
import type { LiveBoard } from './useLiveBoard.js';

/** A control of the board that saves the board setting. */
export type BoardSave = 'finished';

/** One save of the board: the page action that runs it (given the prop) or, for a contributed view, nothing (the injected client does it). */
export interface BoardSaveActions {
	saveLayout: ActionRunner;
	resetLayout: ActionRunner;
	saveCards: ActionRunner;
	resetCards: ActionRunner;
	/** Which actions the page named (a name was given): an action given is used, never replaced by the client. */
	has: { saveLayout: boolean; resetLayout: boolean; saveCards: boolean; resetCards: boolean };
	/** Params of every action (the page's `params` and `projectParam`). */
	params: Record<string, unknown> | undefined;
}

/** Runs a page action; a refusal throws with the words of the failure (the callers show them), never silently. */
async function runAction(runner: ActionRunner, params: Record<string, unknown>, body?: unknown): Promise<void> {
	const ok = await runner.run(params, body);
	if (!ok) {
		const failure = runner.lastFailure();
		throw new Error(
			failure !== null && failure.message !== ''
				? failure.message
				: 'The server gave no reason: check that the task module is running'
		);
	}
}

export interface BoardSavesOptions {
	/** Left out by a contributed view (it cannot declare `$actions`): every save goes through the injected client. */
	actions?: BoardSaveActions;
	live: LiveBoard;
	mounted: { current: boolean };
	projectParam: string;
}

/** The editors of the board (columns and cards): their open state, busy flags, errors and the requests that save or reset. */
export function useBoardSaves(options: BoardSavesOptions) {
	const { live, mounted, projectParam } = options;
	const actions = options.actions;
	const actionParams = { ...(actions?.params ?? {}), projectParam };
	const [configuring, setConfiguring] = useState(false);
	const [configBusy, setConfigBusy] = useState(false);
	const [configError, setConfigError] = useState<string | null>(null);
	// The editor of the layout of the cards: open, saving, and the last refused save or reset.
	const [cardsOpen, setCardsOpen] = useState(false);
	const [cardBusy, setCardBusy] = useState(false);
	const [cardError, setCardError] = useState<string | null>(null);
	// The last refused save of a sort picked on the board (the editor shows its own error).
	const [sortError, setSortError] = useState<string | null>(null);
	// Which control of the board is saving (its own pending text), null when none is.
	const [boardSave, setBoardSave] = useState<BoardSave | null>(null);

	/**
	 * Stores the whole board setting (columns and `finishedFor`, one PUT): from the editor, or from a control of the board with
	 * one changed sort (`sort`) or a changed window of the finished tasks (`finished`).
	 */
	const saveLayout = async (body: BoardConfigBody, from: 'editor' | BoardSave = 'editor'): Promise<boolean> => {
		setConfigBusy(true);
		setBoardSave(from === 'editor' ? null : from);
		setConfigError(null);
		setSortError(null);
		try {
			if (actions?.has.saveLayout) {
				await runAction(actions.saveLayout, actionParams, body);
			} else {
				// TODO(2026-12-24, app-core-owner): contributed views cannot declare $actions; remove with the nested contribution runner
				await getTaskApi().saveBoardLayout(projectParam, body);
			}
			await live.refetch(true);
			if (mounted.current) {
				setConfiguring(false);
			}
			return true;
		} catch (error) {
			if (mounted.current) {
				if (from === 'finished') {
					setSortError(`The finished tasks setting was not saved: ${problemText(error)}`);
				} else {
					setConfigError(`The columns were not saved: ${problemText(error)}`);
				}
			}
			return false;
		} finally {
			if (mounted.current) {
				setConfigBusy(false);
				setBoardSave(null);
			}
		}
	};

	const resetLayout = async (): Promise<boolean> => {
		setConfigBusy(true);
		setConfigError(null);
		try {
			if (actions?.has.resetLayout) {
				await runAction(actions.resetLayout, actionParams);
			} else {
				// TODO(2026-12-24, app-core-owner): contributed views cannot declare $actions; remove with the nested contribution runner
				await getTaskApi().resetBoardLayout(projectParam);
			}
			await live.refetch(true);
			if (mounted.current) {
				setConfiguring(false);
			}
			return true;
		} catch (error) {
			if (mounted.current) {
				setConfigError(`The columns were not reset: ${problemText(error)}`);
			}
			return false;
		} finally {
			if (mounted.current) {
				setConfigBusy(false);
			}
		}
	};

	/** Stores the layout of the cards (PUT, the whole board comes back through the refetch) and closes the editor. */
	const saveCard = async (body: CardBody): Promise<boolean> => {
		setCardBusy(true);
		setCardError(null);
		try {
			if (actions?.has.saveCards) {
				await runAction(actions.saveCards, actionParams, body);
			} else {
				// TODO(2026-12-24, app-core-owner): contributed views cannot declare $actions; remove with the nested contribution runner
				await getTaskApi().saveBoardCards(projectParam, body);
			}
			await live.refetch(true);
			if (mounted.current) {
				setCardsOpen(false);
			}
			return true;
		} catch (error) {
			if (mounted.current) {
				setCardError(`The cards were not saved: ${problemText(error)}`);
			}
			return false;
		} finally {
			if (mounted.current) {
				setCardBusy(false);
			}
		}
	};

	const resetCard = async (): Promise<boolean> => {
		setCardBusy(true);
		setCardError(null);
		try {
			if (actions?.has.resetCards) {
				await runAction(actions.resetCards, actionParams);
			} else {
				// TODO(2026-12-24, app-core-owner): contributed views cannot declare $actions; remove with the nested contribution runner
				await getTaskApi().resetBoardCards(projectParam);
			}
			await live.refetch(true);
			if (mounted.current) {
				setCardsOpen(false);
			}
			return true;
		} catch (error) {
			if (mounted.current) {
				setCardError(`The cards were not reset: ${problemText(error)}`);
			}
			return false;
		} finally {
			if (mounted.current) {
				setCardBusy(false);
			}
		}
	};

	return {
		configuring,
		setConfiguring,
		configBusy,
		configError,
		setConfigError,
		cardsOpen,
		setCardsOpen,
		cardBusy,
		cardError,
		setCardError,
		sortError,
		boardSave,
		saveLayout,
		resetLayout,
		saveCard,
		resetCard,
	};
}
