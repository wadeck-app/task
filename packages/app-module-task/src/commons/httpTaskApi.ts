import { MAX_STREAM_ERRORS } from '@wadeck-app/dsl-lib-task';
import type { BoardWatch, BoardWatchEvents, TaskApi } from '@wadeck-app/dsl-lib-task';

// TODO(2027-01-19, dsl-owner): the board stream (`watchBoard`) becomes an `http` source with `poll` on /tasks/board (or the SourceType registration of app-core).
// It is the only call left: every other read and write of the task components is a typed `$sources` / `$actions` / `$queries` entry of the YAML views.

/** The task module's routes under `apiBase` (e.g. `/api/modules/task`), as the typed client the task components expect. */
export function createHttpTaskApi(apiBase: string): TaskApi {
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
