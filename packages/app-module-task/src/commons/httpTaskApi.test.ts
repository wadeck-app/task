import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiProblem } from '@wadeck-app/dsl-lib-task';
import { createHttpTaskApi } from './httpTaskApi.js';

interface Call {
	url: URL;
	method: string;
	body: string | undefined;
	headers: Record<string, string>;
}

function stubFetch(responder: (call: Call) => Promise<Response> | Response): Call[] {
	const calls: Call[] = [];
	vi.stubGlobal(
		'fetch',
		vi.fn((input: unknown, init?: RequestInit) => {
			const call: Call = {
				url: new URL(String(input), 'http://localhost'),
				method: init?.method ?? 'GET',
				body: typeof init?.body === 'string' ? init.body : undefined,
				headers: Object.fromEntries(
					Object.entries((init?.headers as Record<string, string> | undefined) ?? {}).map(([k, v]) => [k.toLowerCase(), v])
				),
			};
			calls.push(call);
			return new Promise<Response>((resolve, reject) => {
				const abort = (): void => reject(new DOMException('The operation was aborted.', 'AbortError'));
				if (init?.signal?.aborted) {
					abort();
					return;
				}
				init?.signal?.addEventListener('abort', abort);
				Promise.resolve(responder(call)).then(resolve, reject);
			});
		})
	);
	return calls;
}

const json = (body: unknown, status = 200): Response =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const api = createHttpTaskApi('/api/modules/task');

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('createHttpTaskApi: reads', () => {
	it('asks the board route of the project, under the api base', async () => {
		const calls = stubFetch(() => json({ columns: [] }));

		const answer = await api.readBoard('my project', new AbortController().signal);

		expect(answer).toEqual({ columns: [] });
		expect(calls[0]!.url.pathname).toBe('/api/modules/task/tasks/board');
		expect(calls[0]!.url.searchParams.get('project')).toBe('my project');
		expect(calls[0]!.headers['accept']).toBe('application/json');
	});

	it('leaves the optional labels and search parameters out when they are empty', async () => {
		const calls = stubFetch(() => json([]));
		const signal = new AbortController().signal;

		await api.listLabels(undefined, signal);
		await api.searchTasks({ q: 'a b&c', limit: 8, exclude: '' }, signal);

		expect(calls[0]!.url.pathname).toBe('/api/modules/task/labels');
		expect(calls[0]!.url.searchParams.has('project')).toBe(false);
		expect(calls[1]!.url.pathname).toBe('/api/modules/task/tasks/search');
		expect(calls[1]!.url.searchParams.get('q')).toBe('a b&c');
		expect(calls[1]!.url.searchParams.get('limit')).toBe('8');
		expect(calls[1]!.url.searchParams.has('exclude')).toBe(false);
	});

	it('turns an error answer into an ApiProblem with the message and the hint of the route', async () => {
		stubFetch(() => json({ error: 'unknown project', hint: 'use the id' }, 404));

		const problem = (await api.listLabels('x', new AbortController().signal).catch((e: unknown) => e)) as ApiProblem;

		expect(problem).toBeInstanceOf(ApiProblem);
		expect(problem.message).toBe('unknown project');
		expect(problem.hint).toBe('use the id');
		expect(problem.status).toBe(404);
	});

	it('names the status when the error body is not JSON', async () => {
		stubFetch(() => new Response('boom', { status: 502 }));

		const problem = (await api.listLabels('x', new AbortController().signal).catch((e: unknown) => e)) as ApiProblem;

		expect(problem.message).toContain('502');
		expect(problem.message).toContain('boom');
	});

	it('explains a network failure with something to do', async () => {
		stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));

		const problem = (await api.listLabels('x', new AbortController().signal).catch((e: unknown) => e)) as ApiProblem;

		expect(problem).toBeInstanceOf(ApiProblem);
		expect(problem.message).toContain('Failed to fetch');
		expect(problem.hint).toMatch(/reload|running/i);
	});

	it('refuses a success answer that is not JSON, with the fix', async () => {
		stubFetch(() => new Response('<html>', { status: 200 }));

		const problem = (await api.listLabels('x', new AbortController().signal).catch((e: unknown) => e)) as ApiProblem;

		expect(problem.message).toContain('not JSON');
		expect(problem.hint).toMatch(/reload/i);
	});

	it('passes a cancellation through untouched', async () => {
		const controller = new AbortController();
		stubFetch(() => new Promise<Response>(() => undefined));
		const pending = api.listLabels('x', controller.signal).catch((e: unknown) => e);

		controller.abort();

		expect((await pending as { name: string }).name).toBe('AbortError');
	});
});

describe('createHttpTaskApi: changes', () => {
	it('moves a card with a POST of the status to the route of the encoded task id', async () => {
		const calls = stubFetch(() => json({}));

		await api.moveTask('p1', 'a/b', 'doing');

		expect(calls[0]!.method).toBe('POST');
		expect(calls[0]!.url.pathname).toBe('/api/modules/task/tasks/a%2Fb/status');
		expect(calls[0]!.url.searchParams.get('project')).toBe('p1');
		expect(JSON.parse(calls[0]!.body!)).toEqual({ status: 'doing' });
		expect(calls[0]!.headers['content-type']).toBe('application/json');
	});

	it('saves and resets the layout of the columns and of the cards on their own routes', async () => {
		const calls = stubFetch(() => new Response(null, { status: 204 }));

		await api.saveBoardLayout('p1', { columns: [] } as never);
		await api.resetBoardLayout('p1');
		await api.saveBoardCards('p1', { fields: [] } as never);
		await api.resetBoardCards('p1');

		expect(calls.map(call => `${call.method} ${call.url.pathname}`)).toEqual([
			'PUT /api/modules/task/board/config',
			'DELETE /api/modules/task/board/config',
			'PUT /api/modules/task/board/card',
			'DELETE /api/modules/task/board/card',
		]);
		expect(calls[1]!.body).toBeUndefined();
		expect(calls[1]!.headers['content-type']).toBeUndefined();
	});

	it('a refused change rejects with the route message', async () => {
		stubFetch(() => json({ error: 'read only', hint: 'fix the config' }, 409));

		const problem = (await api.moveTask('p1', 'a', 'x').catch((e: unknown) => e)) as ApiProblem;

		expect(problem.message).toBe('read only');
		expect(problem.hint).toBe('fix the config');
	});
});

describe('createHttpTaskApi: watchBoard', () => {
	const events = () => ({ link: vi.fn(), problem: vi.fn(), version: vi.fn(), poll: vi.fn() });

	it('polls every pollSeconds when the host has no EventSource, and stops on close', () => {
		vi.useFakeTimers();
		try {
			vi.stubGlobal('EventSource', undefined);
			const seen = events();

			const watch = api.watchBoard('p1', 5, seen);
			vi.advanceTimersByTime(10_000);
			watch.close();
			vi.advanceTimersByTime(10_000);

			expect(seen.link).toHaveBeenCalledWith('polling');
			expect(seen.poll).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it('follows the stream of the project, reports live, versions and gives up for polling after three errors in a row', () => {
		vi.useFakeTimers();
		try {
			const sources: FakeSource[] = [];
			class FakeSource {
				readonly listeners = new Map<string, Array<(event: { data?: string }) => void>>();
				closed = false;
				constructor(readonly url: string) {
					sources.push(this);
				}
				addEventListener(type: string, listener: (event: { data?: string }) => void): void {
					this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
				}
				close(): void {
					this.closed = true;
				}
				emit(type: string, data?: string): void {
					for (const listener of this.listeners.get(type) ?? []) listener({ data });
				}
			}
			vi.stubGlobal('EventSource', FakeSource);
			const seen = events();

			api.watchBoard('p 1', 5, seen);
			const source = sources[0]!;
			expect(source.url).toBe('/api/modules/task/board/events?project=p%201');
			expect(seen.link).toHaveBeenLastCalledWith('reconnecting');
			source.emit('open');
			expect(seen.link).toHaveBeenLastCalledWith('live');
			source.emit('version', '{"version":"v2"}');
			expect(seen.version).toHaveBeenCalledWith('{"version":"v2"}');
			source.emit('error');
			source.emit('error');
			expect(seen.link).toHaveBeenLastCalledWith('reconnecting');
			source.emit('error');

			expect(source.closed).toBe(true);
			expect(seen.link).toHaveBeenLastCalledWith('polling');
			vi.advanceTimersByTime(5_000);
			expect(seen.poll).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}
	});

	it('says why the stream could not be opened and polls instead', () => {
		vi.useFakeTimers();
		try {
			vi.stubGlobal(
				'EventSource',
				class {
					constructor() {
						throw new Error('blocked by the page policy');
					}
				}
			);
			const seen = events();

			api.watchBoard('p1', 5, seen);

			expect(seen.problem).toHaveBeenCalledWith(expect.stringContaining('blocked by the page policy'));
			expect(seen.link).toHaveBeenLastCalledWith('polling');
		} finally {
			vi.useRealTimers();
		}
	});
});
