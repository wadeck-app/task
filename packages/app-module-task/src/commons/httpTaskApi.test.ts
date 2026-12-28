import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHttpTaskApi } from './httpTaskApi.js';

const api = createHttpTaskApi('/api/modules/task');

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('createHttpTaskApi: watchBoard', () => {
	const events = () => ({ link: vi.fn(), problem: vi.fn(), version: vi.fn(), poll: vi.fn() });

	it('polls every pollSeconds when the host has no EventSource, and stops on close', () => {
		vi.useFakeTimers();
		try {
			vi.stubGlobal('EventSource', undefined);
			const seen = events();

			const watch = api.watchBoard('p1', 5, seen);
			vi.advanceTimersByTime(4_999);
			expect(seen.poll).not.toHaveBeenCalled();
			vi.advanceTimersByTime(5_001);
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

	/** Stubs a controllable EventSource and returns the ones the client creates. */
	function stubStream() {
		const sources: Array<{ url: string; closed: boolean; emit(type: string): void }> = [];
		vi.stubGlobal(
			'EventSource',
			class {
				private readonly listeners = new Map<string, Array<() => void>>();
				closed = false;
				constructor(readonly url: string) {
					sources.push(this);
				}
				addEventListener(type: string, listener: () => void): void {
					this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
				}
				close(): void {
					this.closed = true;
				}
				emit(type: string): void {
					for (const listener of this.listeners.get(type) ?? []) listener();
				}
			}
		);
		return sources;
	}

	it('counts the stream errors again from zero after the stream opens', () => {
		const sources = stubStream();
		const seen = events();

		api.watchBoard('p1', 5, seen);
		const source = sources[0]!;
		for (const type of ['error', 'error', 'open', 'error', 'error']) source.emit(type);

		expect(source.closed).toBe(false);
		expect(seen.link).not.toHaveBeenCalledWith('polling');
	});

	it('closes the stream on close', () => {
		const sources = stubStream();

		api.watchBoard('p1', 5, events()).close();

		expect(sources[0]!.closed).toBe(true);
	});

	it('stops the fallback polling on close', () => {
		vi.useFakeTimers();
		try {
			const sources = stubStream();
			const seen = events();

			const watch = api.watchBoard('p1', 5, seen);
			for (const type of ['error', 'error', 'error']) sources[0]!.emit(type);
			watch.close();
			vi.advanceTimersByTime(30_000);

			expect(seen.poll).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});

	it('encodes a project with "/" and a space once in the stream url', () => {
		const sources = stubStream();

		api.watchBoard('a/b c', 5, events());

		expect(sources[0]!.url).toBe('/api/modules/task/board/events?project=a%2Fb%20c');
	});
});
