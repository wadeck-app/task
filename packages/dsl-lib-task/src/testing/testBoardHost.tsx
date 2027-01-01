import { useState, useSyncExternalStore } from 'react';
import type React from 'react';
import { vi } from 'vitest';
import type { BoardColumnData, BoardStatusData, LayoutColumn } from '../kanban/boardModel.js';
import { fakeBoard } from './testHelpers.js';

/** What the view's `board` source answers (the props the page feeds the component with). */
export interface BoardAnswer {
	columns: BoardColumnData[];
	version: string;
	config?: { isDefault?: boolean; columns?: LayoutColumn[]; finishedFor?: string; card?: unknown };
	allStatuses?: BoardStatusData[];
	hiddenNote?: string | null;
	finishedNote?: string | null;
}

/** One run of a page action, as the host runner receives it. */
export interface HostCall {
	name: string;
	params: Record<string, unknown>;
	body: unknown;
}

/** The names the YAML views give the actions (board-page.yaml, project-board-*.yaml). */
export const BOARD_ACTION_PROPS = {
	moveAction: 'moveCard',
	saveLayoutAction: 'saveBoardLayout',
	resetLayoutAction: 'resetBoardLayout',
	saveCardsAction: 'saveBoardCards',
	resetCardsAction: 'resetBoardCards',
} as const;

export interface BoardHostOptions {
	/** What the `board` source answers NOW (called at mount and at every reload of the source). Default: the first answer again. */
	answer?: () => BoardAnswer | Promise<BoardAnswer>;
	/** The result of an action: an object with `error` makes it fail like the shell does. Default `{}` (success). */
	respond?: (call: HostCall) => unknown | Promise<unknown>;
	/** Like the installed shell: `onRefresh` resolves at once and the new props wait for `arrive()`. */
	deferred?: boolean;
}

export interface BoardHost {
	/** Every action run, in order. */
	calls: HostCall[];
	/** Every reload of a page source (`onRefresh(source)`), in order. */
	refreshes: string[];
	onAction: ReturnType<typeof vi.fn>;
	onRefresh: ReturnType<typeof vi.fn>;
	/** With `deferred`: the reloaded source arrives. */
	arrive: () => Promise<void>;
	/**
	 * Stands for the page: renders `children(props)` with the props the YAML feeds (columns, config, ..., the action names,
	 * `onAction`, `onRefresh`) and re-feeds them with the new `answer()` each time the component reloads the source.
	 */
	Host: (props: {
		first: BoardAnswer;
		children: (props: Record<string, unknown>) => React.ReactElement;
		extra?: Record<string, unknown>;
	}) => React.ReactElement;
}

/** A fake page around KanbanBoard or BoardSettings: it runs their actions (recorded in `calls`) and answers their source reloads. */
export function createBoardHost(options: BoardHostOptions = {}): BoardHost {
	const calls: HostCall[] = [];
	const refreshes: string[] = [];
	let setAnswer: ((answer: BoardAnswer) => void) | undefined;
	let latest: BoardAnswer | undefined;
	const onAction = vi.fn(async (name: string, params: Record<string, unknown>, opts?: { body?: unknown }) => {
		const call: HostCall = { name, params, body: opts?.body };
		calls.push(call);
		return options.respond ? await options.respond(call) : {};
	});
	const feed = async (): Promise<void> => {
		const next = options.answer ? await options.answer() : latest;
		if (next !== undefined) {
			latest = next;
			// Like a fetch: the arrays of a reloaded source are new ones.
			setAnswer?.({ ...next, columns: [...next.columns] });
		}
	};
	const onRefresh = vi.fn(async (source: string) => {
		refreshes.push(source);
		if (options.deferred !== true) {
			await feed();
		}
		return undefined;
	});
	const Host: BoardHost['Host'] = ({ first, children, extra }) => {
		const [answer, set] = useState(first);
		setAnswer = set;
		const events = useSyncExternalStore(fakeBoard.subscribe, fakeBoard.current);
		latest ??= first;
		return children({
			projectParam: 'p1',
			events,
			...BOARD_ACTION_PROPS,
			columns: answer.columns,
			version: answer.version,
			config: answer.config,
			allStatuses: answer.allStatuses,
			hiddenNote: answer.hiddenNote ?? null,
			finishedNote: answer.finishedNote ?? null,
			onAction,
			onRefresh,
			...extra,
		});
	};
	return { calls, refreshes, onAction, onRefresh, arrive: feed, Host };
}
