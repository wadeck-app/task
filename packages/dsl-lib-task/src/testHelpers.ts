import { vi } from 'vitest';
import type { BoardLinkState, BoardWatchEvents, TaskApi } from './taskApi.js';

export interface FetchCall {
	/** The requested address, resolved against a fake origin so `searchParams` works. */
	url: URL;
	signal: AbortSignal | undefined;
	method: string;
	/** The request body as text. */
	body: string | undefined;
	/** Request headers, names lower-cased. */
	headers: Record<string, string>;
}

export interface Deferred<T> {
	promise: Promise<T>;
	resolve: (value: T) => void;
	reject: (reason?: unknown) => void;
}

export function deferred<T>(): Deferred<T> {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

export function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/**
 * Replaces the global fetch. Like the real one it rejects with an AbortError as soon as the request's signal aborts,
 * whatever the responder does, so a test can tell a cancelled request from a finished one.
 */
export function stubFetch(responder: (call: FetchCall) => Promise<Response> | Response): {
	calls: FetchCall[];
	fn: ReturnType<typeof vi.fn>;
} {
	const calls: FetchCall[] = [];
	const fn = vi.fn((input: unknown, init?: RequestInit) => {
		const call: FetchCall = {
			url: new URL(String(input), 'http://localhost'),
			signal: init?.signal ?? undefined,
			method: init?.method ?? 'GET',
			body: typeof init?.body === 'string' ? init.body : undefined,
			headers: Object.fromEntries(
				Object.entries((init?.headers as Record<string, string> | undefined) ?? {}).map(([k, v]) => [
					k.toLowerCase(),
					v,
				])
			),
		};
		calls.push(call);
		return new Promise<Response>((resolve, reject) => {
			const abort = (): void => reject(new DOMException('The operation was aborted.', 'AbortError'));
			if (call.signal?.aborted) {
				abort();
				return;
			}
			call.signal?.addEventListener('abort', abort);
			Promise.resolve(responder(call)).then(resolve, reject);
		});
	});
	vi.stubGlobal('fetch', fn);
	return { calls, fn };
}

export interface FakeWatch {
	project: string;
	pollSeconds: number;
	events: BoardWatchEvents;
	close: ReturnType<typeof vi.fn<() => void>>;
}

const watches: FakeWatch[] = [];

/** What the last watch reports, unless the component closed it (a closed watch says nothing any more). */
function tell(report: (events: BoardWatchEvents) => void): void {
	const watch = fakeBoard.last();
	if (watch.close.mock.calls.length === 0) {
		report(watch.events);
	}
}

/** The scripted board stream of the tests: `api` records every watch, the other methods speak as the host would. */
export const fakeBoard = {
	watches,
	api: {
		watchBoard(project, pollSeconds, events) {
			const watch: FakeWatch = { project, pollSeconds, events, close: vi.fn<() => void>() };
			watches.push(watch);
			return { close: watch.close };
		},
	} satisfies TaskApi,
	reset(): void {
		watches.length = 0;
	},
	last(): FakeWatch {
		const last = watches[watches.length - 1];
		if (!last) {
			throw new Error('No component watched the board');
		}
		return last;
	},
	link: (state: BoardLinkState): void => tell(events => events.link(state)),
	version: (data: string): void => tell(events => events.version(data)),
	problem: (message: string): void => tell(events => events.problem(message)),
	poll: (): void => tell(events => events.poll()),
};
