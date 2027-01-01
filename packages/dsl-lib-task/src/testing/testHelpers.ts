import { vi } from 'vitest';
import type { BoardStream } from '../kanban/useLiveBoard.js';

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

const CLOSED_STREAM: BoardStream = { lines: [], connected: false, generation: 1 };
let stream = CLOSED_STREAM;
const listeners = new Set<() => void>();

function emit(next: BoardStream): void {
	stream = next;
	for (const listener of [...listeners]) {
		listener();
	}
}

/** The scripted board stream of the tests: the data of the view's `boardEvents` source, which the fake page feeds as `events`. */
export const fakeBoard = {
	current: (): BoardStream => stream,
	subscribe(listener: () => void): () => void {
		listeners.add(listener);
		return () => void listeners.delete(listener);
	},
	reset(): void {
		stream = CLOSED_STREAM;
	},
	link: (state: 'live' | 'disconnected'): void => emit({ ...stream, connected: state === 'live' }),
	/** One message of the server, as is (a version). */
	version: (data: string): void => emit({ ...stream, lines: [...stream.lines, data] }),
	/** The source started the lines over (the stream was opened again). */
	startOver: (): void => emit({ ...stream, lines: [], generation: stream.generation + 1 }),
};
