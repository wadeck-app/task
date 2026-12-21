import { ApiProblem, MAX_STREAM_ERRORS } from '@wadeck-app/dsl-lib-task';
import type { BoardWatch, BoardWatchEvents, JsonValue, TaskApi, TaskSearchQuery } from '@wadeck-app/dsl-lib-task';

// TODO(2026-12-26, dsl-owner): temporary host client of the task components (see dsl-lib-task `taskApi.ts`). Each HTTP method (read, move, save, labels,
// search) becomes a typed `$sources` / `$actions` entry of the YAML views, run by the host runner.
// TODO(2027-01-19, dsl-owner): the board stream (`watchBoard`) becomes an `http` source with `poll` on /tasks/board (or the SourceType registration of app-core).

type Query = Record<string, string | undefined>;

function isAbort(error: unknown): boolean {
	return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

async function failureOf(response: Response): Promise<ApiProblem> {
	const text = await response.text().catch(() => '');
	try {
		const body = JSON.parse(text) as { error?: unknown; hint?: unknown; errorText?: unknown };
		const message = typeof body.error === 'string' ? body.error : body.errorText;
		if (typeof message === 'string' && message !== '') {
			return new ApiProblem(message, typeof body.hint === 'string' ? body.hint : undefined, response.status);
		}
	} catch {
		// Not JSON: the status and the start of the body are all there is.
	}
	const detail = text.trim().slice(0, 200);
	return new ApiProblem(`The task module answered ${response.status}${detail ? `: ${detail}` : ''}`, undefined, response.status);
}

function urlOf(apiBase: string, path: string, query: Query): string {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(query)) {
		if (value !== undefined) {
			params.set(key, value);
		}
	}
	const search = params.toString();
	return `${apiBase}${path}${search ? `?${search}` : ''}`;
}

/** The request, with the failures every caller needs worded once: unreachable (with the fix) and a refusal (route message and hint). */
async function send(url: string, init: RequestInit): Promise<Response> {
	let response: Response;
	try {
		response = await fetch(url, init);
	} catch (error) {
		if (isAbort(error)) {
			throw error;
		}
		throw new ApiProblem(
			`Could not reach the task module (${error instanceof Error ? error.message : String(error)})`,
			'Check that app-core is running, then reload the page.'
		);
	}
	if (!response.ok) {
		throw await failureOf(response);
	}
	return response;
}

async function getJson(apiBase: string, path: string, query: Query, signal: AbortSignal): Promise<JsonValue> {
	const response = await send(urlOf(apiBase, path, query), { signal, headers: { accept: 'application/json' } });
	try {
		return (await response.json()) as JsonValue;
	} catch {
		throw new ApiProblem(
			'The task module answered something that is not JSON',
			'Reload the page; if it persists, update the task module.',
			response.status
		);
	}
}

/** A change: the answer is not read (a 2xx means it was accepted). */
async function change(apiBase: string, method: 'POST' | 'PUT' | 'DELETE', path: string, query: Query, body?: unknown): Promise<void> {
	await send(urlOf(apiBase, path, query), {
		method,
		headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});
}

/** The task module's routes under `apiBase` (e.g. `/api/modules/task`), as the typed client the task components expect. */
export function createHttpTaskApi(apiBase: string): TaskApi {
	return {
		readBoard: (project, signal) => getJson(apiBase, '/tasks/board', { project }, signal),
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
		moveTask: (project, taskId, status) =>
			change(apiBase, 'POST', `/tasks/${encodeURIComponent(taskId)}/status`, { project }, { status }),
		saveBoardLayout: (project, body) => change(apiBase, 'PUT', '/board/config', { project }, body),
		resetBoardLayout: project => change(apiBase, 'DELETE', '/board/config', { project }),
		saveBoardCards: (project, body) => change(apiBase, 'PUT', '/board/card', { project }, body),
		resetBoardCards: project => change(apiBase, 'DELETE', '/board/card', { project }),
		listLabels: (project, signal) => getJson(apiBase, '/labels', { project: project || undefined }, signal),
		searchTasks: (query: TaskSearchQuery, signal) =>
			getJson(
				apiBase,
				'/tasks/search',
				{
					q: query.q,
					limit: String(query.limit),
					project: query.project || undefined,
					exclude: query.exclude || undefined,
					excludeDescendantsOf: query.excludeDescendantsOf || undefined,
				},
				signal
			),
	};
}
