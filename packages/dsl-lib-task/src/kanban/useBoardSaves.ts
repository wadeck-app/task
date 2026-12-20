import { useState } from 'react';
import { deleteJson, putJson, problemText } from '../apiFetch.js';
import type { BoardConfigBody } from './boardModel.js';
import type { CardBody } from './cardLayout.js';
import type { LiveBoard } from './useLiveBoard.js';

/** A control of the board that saves the board setting. */
export type BoardSave = 'finished';

export interface BoardSavesOptions {
	live: LiveBoard;
	mounted: { current: boolean };
	projectParam: string;
	configPath: string;
	cardPath: string;
	/** Resolved at call time: the `apiBase` prop, else the configured one. */
	apiBase: () => string;
}

/** The editors of the board (columns and cards): their open state, busy flags, errors and the requests that save or reset. */
export function useBoardSaves(options: BoardSavesOptions) {
	const { live, mounted, projectParam, configPath, cardPath } = options;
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
			await putJson(configPath, { project: projectParam }, body, { apiBase: options.apiBase() });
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
			await deleteJson(configPath, { project: projectParam }, { apiBase: options.apiBase() });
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
			await putJson(cardPath, { project: projectParam }, body, { apiBase: options.apiBase() });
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
			await deleteJson(cardPath, { project: projectParam }, { apiBase: options.apiBase() });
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
