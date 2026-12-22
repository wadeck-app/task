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
