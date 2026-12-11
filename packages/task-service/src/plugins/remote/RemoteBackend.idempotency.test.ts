import * as fs from 'node:fs';
import * as path from 'node:path';

import { BackendRejectedError } from '@wadeck-app/task-core';

import { JOURNAL_FILE } from '../../idempotency/idempotencyJournal.js';
import { createRequestHandler } from '../../server/requestHandler.js';
import type { RequestHandler, ServiceResponse } from '../../server/requestHandler.js';
import { RecordingSink } from '../../server/testHelpers.js';
import { createTestContext } from '../../testing/testHelpers.js';
import type { TestContext } from '../../testing/testHelpers.js';
import type { TransportInstance } from '../kinds.js';
import { RemoteBackend } from './RemoteBackend.js';

// The keyed create over the remote strategy: the SERVER keeps the journal, the client sends the key and learns from `info` whether the
// server can honour it. Client and server run in one process; the transport hands the request to the handler (no network).

const KEY = '3f2b6c1e-8d44-4f0a-9a57-0c1d2e3f4a5b';
const INPUT = { title: 'Retry me', status: 'backlog' };

let test: TestContext;
let sink: RecordingSink;
let handler: RequestHandler;
/** Every request the client sent: method, path, body. */
let sent: Array<{ method: string; path: string; body: unknown }>;
/** Wraps the answer of the server (to lose it, or to play an old server). */
let answerOf: (request: { method: string; path: string }, answer: ServiceResponse) => ServiceResponse | Promise<never>;

function transport(): TransportInstance {
	return {
		baseUrl: 'in-process://box',
		headers: () => ({}),
		describe: () => [],
		dispose: () => Promise.resolve(),
		async fetch(
			requestPath: string,
			init: { method?: string; headers?: Record<string, string>; body?: string } = {}
		) {
			const headers: Record<string, string> = {};
			for (const [name, value] of Object.entries(init.headers ?? {})) headers[name.toLowerCase()] = value;
			const body = init.body === undefined ? undefined : (JSON.parse(init.body) as unknown);
			const method = init.method ?? 'GET';
			sent.push({ method, path: requestPath, body });
			const answer = await answerOf(
				{ method, path: requestPath },
				await handler.handle({ method, path: requestPath, headers, readBody: () => Promise.resolve(body) })
			);
			return new Response(JSON.stringify(answer.body), { status: answer.status, headers: answer.headers });
		},
	} as unknown as TransportInstance;
}

beforeEach(() => {
	test = createTestContext();
	sink = new RecordingSink();
	sent = [];
	answerOf = (_request, answer) => answer;
	handler = createRequestHandler({
		ctx: { ...test.ctx, project: { id: 'ab12cd34', name: 'served', path: test.rootDir } },
		eventSink: sink,
		redact: [test.rootDir],
	});
});
afterEach(() => test.cleanup());

const client = (): RemoteBackend => new RemoteBackend({ transport: transport(), projectName: 'served' });

describe('RemoteBackend.createKeyed', () => {
	it('asks the server once (info), sends the key in the body, and answers the task', async () => {
		const backend = client();

		const first = await backend.createKeyed(INPUT, KEY);

		expect(first.duplicate).toBe(false);
		expect(first.task.title).toBe('Retry me');
		expect(sent.map(request => `${request.method} ${request.path}`)).toEqual(['GET /v1/info', 'POST /v1/tasks']);
		expect(sent[1]!.body).toMatchObject({ ...INPUT, idempotencyKey: KEY });
	});

	it('answers the SAME task, flagged duplicate, when the answer of the first attempt was lost and the caller retries', async () => {
		const backend = client();
		// The server saved the task and the answer never arrived: the client sees a failure after the write.
		let lose = true;
		answerOf = (request, answer) => {
			if (lose && request.method === 'POST') {
				lose = false;
				return Promise.reject(new Error('the connection was lost')) as Promise<never>;
			}
			return answer;
		};

		await expect(backend.createKeyed(INPUT, KEY)).rejects.toThrow('the connection was lost');
		const retried = await backend.createKeyed(INPUT, KEY);

		expect(retried.duplicate).toBe(true);
		expect((await backend.list()).filter(task => task.title === 'Retry me')).toHaveLength(1);
		await handler.flushEvents();
		expect(sink.names()).toEqual(['onTaskCreated']);
	});

	it('learns the answer of info once: a second keyed create does not ask again', async () => {
		const backend = client();

		await backend.createKeyed(INPUT, KEY);
		await backend.createKeyed({ ...INPUT, title: 'Another' }, `${KEY}-2`);

		expect(sent.filter(request => request.path === '/v1/info')).toHaveLength(1);
	});

	it('does not touch a keyless create: no info, no key in the body, same request as before', async () => {
		const backend = client();

		await backend.create(INPUT);

		expect(sent.map(request => `${request.method} ${request.path}`)).toEqual(['POST /v1/tasks']);
		expect(sent[0]!.body).not.toHaveProperty('idempotencyKey');
		expect(fs.existsSync(path.join(test.rootDir, 'data', JOURNAL_FILE))).toBe(false);
	});

	it('refuses loudly, sending NOTHING, when the server does not say it keeps a journal (an older server)', async () => {
		answerOf = (request, answer) => {
			if (request.path !== '/v1/info') return answer;
			const { idempotentCreate: _gone, ...old } = answer.body as Record<string, unknown>;
			return { ...answer, body: old };
		};
		const backend = client();

		const failure = await backend.createKeyed(INPUT, KEY).catch((error: unknown) => error);

		expect(failure).toBeInstanceOf(BackendRejectedError);
		expect((failure as BackendRejectedError).message).toContain('does not keep an idempotency journal');
		expect((failure as BackendRejectedError).message).toContain('create was NOT sent');
		expect((failure as BackendRejectedError).hint).toContain('task strategy check');
		expect(sent.map(request => request.path)).toEqual(['/v1/info']);
		expect(await backend.list()).toHaveLength(0);
	});

	it('reuses what a first call already learned (a project handshake): no extra info for the key', async () => {
		const backend = new RemoteBackend({ transport: transport(), projectName: 'served', expectedProject: 'served' });

		await backend.list();
		await backend.createKeyed(INPUT, KEY);

		expect(sent.filter(request => request.path === '/v1/info')).toHaveLength(1);
	});

	it('relays a refusal of the server (key reused for other content) as a rejected request with its hint', async () => {
		const backend = client();
		await backend.createKeyed(INPUT, KEY);

		const failure = await backend
			.createKeyed({ ...INPUT, title: 'Other text' }, KEY)
			.catch((error: unknown) => error);

		expect(failure).toBeInstanceOf(BackendRejectedError);
		expect((failure as BackendRejectedError).message).toContain('different task');
		expect((failure as BackendRejectedError).hint).toContain('NEW key');
	});
});
