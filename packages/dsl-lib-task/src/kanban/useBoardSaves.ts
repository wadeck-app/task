import { useState } from 'react';
import { problemText } from '../actions/problems.js';
import { missingActionFix, missingPropText } from '../shared/authoring.js';
import type { ActionRunner } from '../actions/useAction.js';
import type { BoardConfigBody } from './boardModel.js';
import type { CardBody } from './cardLayout.js';
import type { LiveBoard } from './useLiveBoard.js';

/** A control of the board that saves the board setting. */
export type BoardSave = 'finished';

/** The four saves of the board: the view's `$actions` that run them. Each must be named by its prop: a missing one is an authoring error at the save. */
export interface BoardSaveActions {
	saveLayout: ActionRunner;
	resetLayout: ActionRunner;
	saveCards: ActionRunner;
	resetCards: ActionRunner;
	/** Which actions the view named (a name was given). */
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
	actions: BoardSaveActions;
	/** The component name, for its authoring errors. */
	who: string;
	live: LiveBoard;
	mounted: { current: boolean };
	projectParam: string;
}

/** The editors of the board (columns and cards): their open state, busy flags, errors and the requests that save or reset. */
export function useBoardSaves(options: BoardSavesOptions) {
	const { live, mounted, projectParam } = options;
	const { actions, who } = options;
	const actionParams = { ...(actions.params ?? {}), projectParam };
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

	// Runs one save through its page action; a missing prop is an authoring error naming the prop and the YAML to add (thrown: the callers show it).
	const runSave = async (
		key: keyof BoardSaveActions['has'],
		prop: string,
		entry: string,
		url: string,
		body?: unknown
	): Promise<void> => {
		if (!actions.has[key]) {
			throw new Error(missingPropText(who, prop, missingActionFix(prop, entry, `\`${entry}: { $type: http, url: ${url}, resultKey: boardResult }\``)));
		}
		await runAction(actions[key], actionParams, body);
	};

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
			await runSave('saveLayout', 'saveLayoutAction', 'saveBoardLayout', 'PUT /api/modules/task/board/config?project={projectParam}&inlineErrors=true', body);
			await live.reload();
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
			await runSave('resetLayout', 'resetLayoutAction', 'resetBoardLayout', 'DELETE /api/modules/task/board/config?project={projectParam}&inlineErrors=true');
			await live.reload();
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
			await runSave('saveCards', 'saveCardsAction', 'saveBoardCards', 'PUT /api/modules/task/board/card?project={projectParam}&inlineErrors=true', body);
			await live.reload();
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
			await runSave('resetCards', 'resetCardsAction', 'resetBoardCards', 'DELETE /api/modules/task/board/card?project={projectParam}&inlineErrors=true');
			await live.reload();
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
