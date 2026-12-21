import type { BoardConfigBody } from './kanban/boardModel.js';
import type { CardBody } from './kanban/cardLayout.js';

// TODO(2026-12-26, dsl-owner): temporary typed client. The components that still talk to the module's API themselves (board, label search, task picker)
// get it from the host (`createTaskLibEntries({ api })`), one typed method per endpoint, no `fetch` in this library. It goes away when each call is a typed
// `$sources` / `$actions` entry of the YAML views run by the host runner.
// TODO(2027-01-19, dsl-owner): the live board stream (`watchBoard`) becomes an `http` source with `poll` on /tasks/board (or the SourceType registration of app-core).

/** What an endpoint of the module answers: JSON, validated by the caller (a parser of the library), never trusted as typed. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** How the board follows the server: through the event stream, reconnecting, or by polling when the stream is not available. */
export type BoardLinkState = 'live' | 'reconnecting' | 'polling';

/** Stream errors in a row (no open between them) after which the stream is given up for polling. */
export const MAX_STREAM_ERRORS = 3;

/** What the host tells the board while it watches the server for it. */
export interface BoardWatchEvents {
	link(state: BoardLinkState): void;
	/** Something to show (the stream could not be opened, ...). */
	problem(message: string): void;
	/** The `version` event: the raw `data` of the message. */
	version(data: string): void;
	/** A polling tick: fetch the board again. */
	poll(): void;
}

export interface BoardWatch {
	close(): void;
}

export interface TaskSearchQuery {
	q: string;
	limit: number;
	project?: string;
	exclude?: string;
	excludeDescendantsOf?: string;
}

/**
 * The endpoints of the task module the library's components call. Every method rejects with an {@link ApiProblem} (route message and hint) or, when
 * `signal` was aborted, with the cancellation untouched (see {@link isAbort}).
 */
export interface TaskApi {
	/** `GET /tasks/board`: the board of a project (columns, version, meta). */
	readBoard(project: string, signal: AbortSignal): Promise<JsonValue>;
	/**
	 * `GET /board/events` (SSE): follows the versions of a project's board. The host owns the stream, its reconnections and the polling fallback
	 * (every `pollSeconds`, also when the stream is not available) and reports through `events`; `close` stops all of it.
	 */
	watchBoard(project: string, pollSeconds: number, events: BoardWatchEvents): BoardWatch;
	/** `POST /tasks/:id/status`. */
	moveTask(project: string, taskId: string, status: string): Promise<void>;
	/** `PUT /board/config`. */
	saveBoardLayout(project: string, body: BoardConfigBody): Promise<void>;
	/** `DELETE /board/config`. */
	resetBoardLayout(project: string): Promise<void>;
	/** `PUT /board/card`. */
	saveBoardCards(project: string, body: CardBody): Promise<void>;
	/** `DELETE /board/card`. */
	resetBoardCards(project: string): Promise<void>;
	/** `GET /labels`: the labels in use (`project` absent = the project of the page). */
	listLabels(project: string | undefined, signal: AbortSignal): Promise<JsonValue>;
	/** `GET /tasks/search`. */
	searchTasks(query: TaskSearchQuery, signal: AbortSignal): Promise<JsonValue>;
}

/** A failed call to the module's API, with the route's own hint when it gave one. */
export class ApiProblem extends Error {
	readonly hint: string | undefined;
	readonly status: number | undefined;

	constructor(message: string, hint?: string, status?: number) {
		super(message);
		this.name = 'ApiProblem';
		this.hint = hint;
		this.status = status;
	}
}

/** Whether an error is the cancellation of a request (the caller started a newer one): not a problem to show. */
export function isAbort(error: unknown): boolean {
	// A DOMException is not always an Error of this realm (jsdom), so only the name is trusted.
	return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

/** The text to show for any error: the message, then the hint of the route when there is one. */
export function problemText(error: unknown): string {
	if (error instanceof ApiProblem) {
		return error.hint ? `${error.message}${/[.!?]$/.test(error.message) ? ' ' : '. '}${error.hint}` : error.message;
	}
	return error instanceof Error ? error.message : String(error);
}

/** {@link problemText} without its closing full stops, to place inside a sentence of ours ("...: <problem>. Reload..."): no "..". */
export function problemClause(error: unknown): string {
	return problemText(error).replace(/[.\s]+$/, '');
}

let current: TaskApi | undefined;

/** Set by `createTaskLibEntries` (and by tests). */
export function setTaskApi(api: TaskApi | undefined): void {
	current = api;
}

/** The host's client; a missing one is a configuration error, never a silent no-op. */
export function getTaskApi(): TaskApi {
	if (current === undefined) {
		throw new Error(
			'dsl-lib-task has no TaskApi: pass `api` to createTaskLibEntries({ routeBase, api }) in the module\'s src/dsl-components/index.ts.'
		);
	}
	return current;
}
