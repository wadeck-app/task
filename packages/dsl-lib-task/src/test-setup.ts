import '@testing-library/jest-dom/vitest';
import { beforeEach } from 'vitest';
import { MAX_STREAM_ERRORS, setTaskApi } from './taskApi.js';
import type { BoardWatch, BoardWatchEvents, TaskApi } from './taskApi.js';

// jsdom has no ResizeObserver, which the dsl-ui Tooltip card positioning needs as soon as a tooltip opens (hover or focus).
if (typeof globalThis.ResizeObserver === 'undefined') {
	globalThis.ResizeObserver = class {
		observe(): void {}
		unobserve(): void {}
		disconnect(): void {}
	};
}

// The tests stub the global EventSource: this client (same stream as the module's host client, app-module-task/src/commons/httpTaskApi.ts) talks to it.
// TODO(2027-01-19): goes away with the board stream of the TaskApi.
function createStreamTestApi(apiBase: string): TaskApi {
	return {
		watchBoard(project: string, pollSeconds: number, events: BoardWatchEvents): BoardWatch {
			let source: EventSource | undefined;
			let timer: ReturnType<typeof setInterval> | undefined;
			const startPolling = (): void => {
				events.link('polling');
				timer = setInterval(() => events.poll(), pollSeconds * 1000);
			};
			if (typeof globalThis.EventSource === 'undefined') {
				startPolling();
			} else {
				events.link('reconnecting');
				let errors = 0;
				try {
					source = new globalThis.EventSource(`${apiBase}/board/events?project=${encodeURIComponent(project)}`);
				} catch (error) {
					events.problem(
						`The live connection could not be opened (${error instanceof Error ? error.message : String(error)}); the board polls every ${pollSeconds} s instead.`
					);
					startPolling();
				}
				source?.addEventListener('open', () => {
					errors = 0;
					events.link('live');
				});
				source?.addEventListener('error', () => {
					errors += 1;
					if (errors >= MAX_STREAM_ERRORS) {
						source?.close();
						startPolling();
					} else {
						events.link('reconnecting');
					}
				});
				source?.addEventListener('version', event => events.version((event as MessageEvent<string>).data));
			}
			return {
				close: () => {
					source?.close();
					if (timer !== undefined) {
						clearInterval(timer);
					}
				},
			};
		},
	};
}

beforeEach(() => setTaskApi(createStreamTestApi('/api/modules/task')));
