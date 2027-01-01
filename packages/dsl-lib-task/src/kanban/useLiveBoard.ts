import { useCallback, useEffect, useRef, useState } from 'react';
import { isAbort, problemClause } from '../actions/problems.js';
import { REFRESH_FIX, missingPropText } from '../shared/authoring.js';
import { parseCardLayout } from './cardLayout.js';
import { isColumnSort, isFinishedFor, normalizeColumns } from './boardModel.js';
import type { BoardColumnData, BoardLayoutData, BoardStatusData } from './boardModel.js';

export type LiveState = 'live' | 'disconnected';

/**
 * How long an open stream must stay down before it is called disconnected. After an action the page reads all its sources
 * again, which opens a new stream (not connected for an instant). Shorter than the 5 s the server makes the browser wait
 * before it reconnects (boardEvents.ts), so a real break is still shown.
 */
export const DISCONNECT_GRACE_MS = 2000;

/** The data of the view's `boardEvents` source (`$type: sse` on GET /board/events): one line per message of the server. */
export interface BoardStream {
	lines: string[];
	connected: boolean;
	/** Changes each time the lines are started over (the stream was opened again). */
	generation: number;
}

export interface LiveBoardOptions {
	/** The component name, for its authoring errors ("KanbanBoard", "BoardSettings"). */
	who: string;
	/** The first cards (the view's `board` source); undefined = none yet, nothing is shown. */
	columns: BoardColumnData[] | undefined;
	version: string;
	/** Empty: the board cannot refresh (the component says so). */
	projectParam: string;
	/** The stream of the view's `boardEvents` source; undefined = none (not bound, or the source failed). */
	events: BoardStream | undefined;
	/** The layout of the first answer (the page gives it with the first columns); the board then follows the server. */
	layout?: BoardLayoutData | null;
	/** The `hiddenNote` of the first answer (the page gives it with the first columns). */
	hiddenNote?: string | null;
	/** The `finishedNote` of the first answer. */
	finishedNote?: string | null;
	/**
	 * The page's source reload (`$ctx.$refresh`), given by the view as `onRefresh`: the board is read again by reloading the
	 * view's source `board`, and the new props (`current`) are adopted. Not given: an authoring error is shown at the first refresh.
	 */
	refresh?: (source: string) => Promise<unknown>;
	/** The props the view's `board` source feeds; adopted when `columns` changes (only with `refresh`). */
	current?: {
		columns: BoardColumnData[] | undefined;
		version: string;
		config: unknown;
		allStatuses: unknown;
		hiddenNote: string | null;
		finishedNote: string | null;
	};
}

/** How long a save waits for the reloaded source before saying it did not arrive. */
export const RELOAD_TIMEOUT_MS = 30_000;

/** The page source that feeds the board (board-page.yaml). */
export const BOARD_SOURCE = 'board';

export interface LiveBoard {
	columns: BoardColumnData[];
	version: string;
	/** An answer was applied (initial columns count). */
	loaded: boolean;
	/** What the last applied answer said besides the cards. */
	meta: BoardMeta;
	/** Counts the answers applied: a change tells the board that the server spoke. */
	generation: number;
	link: LiveState;
	/** Why the last refresh failed, in words; null after a good one. */
	problem: string | null;
	/**
	 * Fetches the board now. Without `force` an answer with the version already shown changes nothing. Resolves false when
	 * the fetch failed (the problem is set), true otherwise.
	 */
	refetch: (force?: boolean) => Promise<boolean>;
	/**
	 * After a save: a forced refetch that resolves only once the reloaded source arrived (the shell's `$refresh` resolves
	 * before it). Resolves false, with the problem set, when it failed or did not arrive within `RELOAD_TIMEOUT_MS`.
	 */
	reload: () => Promise<boolean>;
	/** While true an answer waits instead of replacing the cards (a card is being dragged). */
	holdRef: { current: boolean };
	/** Ends the hold and applies the answer that waited, if any. */
	release: () => void;
}

/** The version a `version` event carries: the plain text, or a JSON string, or a JSON object with `version`. */
export function versionOfEvent(data: string | undefined): string | undefined {
	if (data === undefined || data === '') {
		return undefined;
	}
	try {
		const parsed: unknown = JSON.parse(data);
		if (typeof parsed === 'string') {
			return parsed;
		}
		if (typeof parsed === 'number') {
			return String(parsed);
		}
		if (typeof parsed === 'object' && parsed !== null) {
			const version = (parsed as { version?: unknown }).version;
			return typeof version === 'string' || typeof version === 'number' ? String(version) : undefined;
		}
	} catch {
		// Not JSON: the text itself is the version.
	}
	return data;
}

/** One message of the board stream: the new version, or why the server cannot read it (`{error, hint}`). */
export function readStreamLine(line: string): { version?: string | undefined; problem?: string } {
	try {
		const parsed: unknown = JSON.parse(line);
		if (isObject(parsed) && typeof parsed['error'] === 'string') {
			const hint = typeof parsed['hint'] === 'string' ? ` ${parsed['hint']}` : '';
			return { problem: `The board cannot follow the changes: ${parsed['error']}.${hint}` };
		}
	} catch {
		// Not JSON: versionOfEvent takes the text itself as the version.
	}
	return { version: versionOfEvent(line) };
}

/** The fields of a board answer that are not cards. */
export interface BoardMeta {
	/** The answer was `{blank: true}`: nothing to show. */
	blank: boolean;
	warning: string | null;
	tasksHref: string | null;
	emptyText: string | null;
	/** One sentence counting the tasks in statuses no column lists (they are not on the board); null when there are none. */
	hiddenNote: string | null;
	/** One sentence about the finished tasks the `finishedFor` window hides (or shows for want of a date); null when nothing to say. */
	finishedNote: string | null;
	readOnly: boolean | undefined;
	/** The stored layout and the statuses it can place; null when the answer has none (the editor is then not offered). */
	layout: BoardLayoutData | null;
}

const NO_META: BoardMeta = {
	blank: false,
	warning: null,
	tasksHref: null,
	emptyText: null,
	hiddenNote: null,
	finishedNote: null,
	readOnly: undefined,
	layout: null,
};

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** The `config` and `allStatuses` of a board answer, or null when either is missing or malformed. */
export function layoutOf(raw: Record<string, unknown>): BoardLayoutData | null {
	const config = raw['config'];
	const all = raw['allStatuses'];
	if (!isObject(config) || !Array.isArray(config['columns']) || !Array.isArray(all)) {
		return null;
	}
	const columns: BoardLayoutData['columns'] = [];
	for (const column of config['columns']) {
		if (!isObject(column) || typeof column['name'] !== 'string' || !Array.isArray(column['statuses'])) {
			return null;
		}
		const sort = column['sort'];
		// Only the known keys are kept: a legacy `groupStyle` (D24) is dropped here, so no PUT sends it back.
		columns.push({
			name: column['name'],
			statuses: column['statuses'].filter((x): x is string => typeof x === 'string'),
			...(isColumnSort(sort) ? { sort } : {}),
		});
	}
	const allStatuses: BoardStatusData[] = [];
	for (const status of all) {
		if (!isObject(status) || typeof status['name'] !== 'string') {
			return null;
		}
		allStatuses.push(status as unknown as BoardStatusData);
	}
	// An unknown window is dropped: the controls then say "No limit", which is what a missing key means.
	const finishedFor = config['finishedFor'];
	const card = parseCardLayout(config['card']);
	return {
		isDefault: config['isDefault'] === true,
		columns,
		allStatuses,
		...(isFinishedFor(finishedFor) ? { finishedFor } : {}),
		...(card === undefined ? {} : { card }),
	};
}

interface Shown {
	columns: BoardColumnData[];
	version: string;
	meta: BoardMeta;
}

/**
 * The cards of a board that follow the server: the view's stream source tells when the version changed and the board is
 * fetched again then. One request at a time (a newer one aborts the older).
 */
export function useLiveBoard(options: LiveBoardOptions): LiveBoard {
	const [shown, setShown] = useState<Shown>({
		columns: options.columns ?? [],
		version: options.version,
		meta: {
			...NO_META,
			layout: options.layout ?? null,
			hiddenNote: text(options.hiddenNote),
			finishedNote: text(options.finishedNote),
		},
	});
	const [loaded, setLoaded] = useState(options.columns !== undefined);
	const [generation, setGeneration] = useState(0);
	const [problem, setProblem] = useState<string | null>(null);

	const config = useRef(options);
	config.current = options;
	const versionRef = useRef(options.version);
	const loadedRef = useRef(options.columns !== undefined);
	loadedRef.current = loaded;
	const controller = useRef<AbortController | null>(null);
	// The version a request is already fetching: a repeated event for it starts nothing.
	const fetching = useRef<string | undefined>(undefined);
	const mounted = useRef(true);
	const holdRef = useRef(false);
	const waiting = useRef<Shown | null>(null);
	// A forced refresh was asked and its new props have not been adopted yet (a forced one applies even with the same version).
	const forcePending = useRef(false);
	const adoptedColumns = useRef(options.current?.columns);
	// The saves waiting for the reloaded source.
	const arrivals = useRef<Array<() => void>>([]);

	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			controller.current?.abort();
		};
	}, []);

	const apply = useCallback((next: Shown): void => {
		versionRef.current = next.version;
		setShown(next);
		setLoaded(true);
		setGeneration(value => value + 1);
	}, []);

	const release = useCallback((): void => {
		holdRef.current = false;
		const next = waiting.current;
		waiting.current = null;
		if (next !== null && mounted.current) {
			apply(next);
		}
	}, [apply]);

	const refetch = useCallback(
		async (force = false): Promise<boolean> => {
			const { who } = config.current;
			controller.current?.abort();
			const mine = new AbortController();
			controller.current = mine;
			try {
				const { refresh } = config.current;
				if (refresh !== undefined) {
					// The page reloads its `board` source; the answer arrives as new props, adopted by the effect below (held while a card is dragged).
					forcePending.current = forcePending.current || force;
					await refresh(BOARD_SOURCE);
					if (mine.signal.aborted || !mounted.current) {
						return true;
					}
					setProblem(null);
					return true;
				}
				// No `onRefresh`: the view did not give the page's source reload, so nothing can read the board again. Said, never silent.
				setProblem(missingPropText(who, 'onRefresh', REFRESH_FIX));
				return false;
			} catch (error) {
				if (isAbort(error) || !mounted.current) {
					return true;
				}
				const first = !loadedRef.current;
				setProblem(
					first
						? `The board could not be loaded: ${problemClause(error)}. Reload the page; if it persists, check that app-core is running and the project can be read (task storage check).`
						: `The board could not be refreshed: ${problemClause(error)}. The cards shown may be out of date; it tries again at the next change.`
				);
				return false;
			} finally {
				if (controller.current === mine) {
					controller.current = null;
					fetching.current = undefined;
				}
			}
		},
		[apply]
	);

	const reload = useCallback(async (): Promise<boolean> => {
		if (config.current.refresh === undefined) {
			return refetch(true);
		}
		let timer: ReturnType<typeof setTimeout> | undefined;
		// Registered before the refresh: the props may arrive before it resolves.
		const arrived = new Promise<boolean>(resolve => {
			arrivals.current.push(() => resolve(true));
			timer = setTimeout(() => resolve(false), RELOAD_TIMEOUT_MS);
		});
		try {
			if (!(await refetch(true))) {
				return false;
			}
			const inTime = await arrived;
			if (!inTime && mounted.current) {
				setProblem(
					`The settings were saved, but the reloaded board did not arrive within ${RELOAD_TIMEOUT_MS / 1000} s: what is shown may be out of date. Reload the page.`
				);
			}
			return inTime;
		} finally {
			clearTimeout(timer);
		}
	}, [refetch]);

	// The page reloaded its `board` source: its new props are an answer, applied (or held) like a fetched one.
	const givenColumns = options.current?.columns;
	useEffect(() => {
		const given = config.current.current;
		if (config.current.refresh === undefined || given === undefined || givenColumns === adoptedColumns.current) {
			return;
		}
		adoptedColumns.current = givenColumns;
		if (givenColumns === undefined) {
			return;
		}
		// Batched with the state below: a waiting save goes on once the new board is applied.
		for (const arrive of arrivals.current.splice(0)) {
			arrive();
		}
		const force = forcePending.current;
		forcePending.current = false;
		try {
			const columns = normalizeColumns(givenColumns);
			const version = given.version;
			if (!force && version !== '' && version === versionRef.current) {
				return;
			}
			const next: Shown = {
				columns,
				version,
				meta: {
					...NO_META,
					hiddenNote: text(given.hiddenNote),
					finishedNote: text(given.finishedNote),
					layout:
						given.config === undefined
							? null
							: layoutOf({ config: given.config, allStatuses: given.allStatuses }),
				},
			};
			setProblem(null);
			if (holdRef.current) {
				waiting.current = next;
			} else {
				apply(next);
			}
		} catch (error) {
			setProblem(
				`The board could not be refreshed: ${problemClause(error)}. The cards shown may be out of date; it tries again at the next change.`
			);
		}
	}, [givenColumns]);

	// The source owns the stream and its reconnections; nothing is read on a timer while it is down.
	const { events, projectParam } = options;
	const lastLine = events?.lines[events.lines.length - 1];
	const message = lastLine === undefined ? undefined : readStreamLine(lastLine);
	useEffect(() => {
		if (projectParam === '' || message === undefined || message.problem !== undefined) {
			return;
		}
		const { version } = message;
		if (version === undefined || version === versionRef.current || version === fetching.current) {
			return;
		}
		fetching.current = version;
		void refetch();
	}, [lastLine, events?.generation, projectParam, refetch]);

	const connected = events?.connected === true;
	const wasConnected = useRef(false);
	wasConnected.current ||= connected;
	// The open stream has been down for the whole grace period.
	const [lost, setLost] = useState(false);
	useEffect(() => {
		if (connected || !wasConnected.current) {
			setLost(false);
			return;
		}
		const timer = setTimeout(() => setLost(true), DISCONNECT_GRACE_MS);
		return () => clearTimeout(timer);
	}, [connected]);
	// No grace before the first connection, nor without a stream at all.
	const inGrace = events !== undefined && wasConnected.current && !lost;

	const unreadable =
		message !== undefined && message.problem === undefined && message.version === undefined
			? 'The live connection sent a version the board cannot read. Reload the page; if it persists, update the task module.'
			: null;

	return {
		columns: shown.columns,
		version: shown.version,
		meta: shown.meta,
		loaded,
		generation,
		link: connected || inGrace ? 'live' : 'disconnected',
		problem: problem ?? message?.problem ?? unreadable,
		refetch,
		reload,
		holdRef,
		release,
	};
}
