import { Readable } from 'node:stream';

import { buildRequest, requestVersion } from '@wadeck-app/task-core';

import { startServerFixture } from './testHelpers.js';
import type { ServerFixture } from './testHelpers.js';
import { serveStdioRequest } from './stdioServer.js';
import type { StdioAnswer } from './stdioServer.js';

// `task serve --stdio` is ONE process per request: nothing lives in memory between two requests, so the journal of a keyed create is
// the file of the project's data folder. Each call below is a new "process" (its own handler) over the same project.

const KEY = '3f2b6c1e-8d44-4f0a-9a57-0c1d2e3f4a5b';
const BODY = { title: 'Retry me', status: 'backlog' };

let fixture: ServerFixture | undefined;
afterEach(async () => {
	await fixture?.stop();
	fixture = undefined;
});

function createEnvelope(body: unknown): string {
	const { method, path } = buildRequest('create', {});
	return JSON.stringify({ method, path, headers: { 'X-Task-Protocol': String(requestVersion('create')) }, body });
}

const serve = (f: ServerFixture, body: unknown): Promise<StdioAnswer> =>
	serveStdioRequest(Readable.from([createEnvelope(body)]), { ctx: f.ctx });

describe('a keyed create over stdio: one process per request, the journal is a file', () => {
	it('creates in the first process and answers the same task, flagged duplicate, in the second', async () => {
		fixture = await startServerFixture();

		const first = await serve(fixture, { ...BODY, idempotencyKey: KEY });
		const second = await serve(fixture, { ...BODY, idempotencyKey: KEY });

		expect(first.status).toBe(201);
		expect(second.status).toBe(200);
		expect(second.body).toMatchObject({ duplicate: true });
		expect((second.body as { result: { id: string } }).result.id).toBe(
			(first.body as { result: { id: string } }).result.id
		);
		expect(await fixture.ctx.store.list()).toHaveLength(1);
	});

	it('shares the journal with the HTTP server of the same project', async () => {
		fixture = await startServerFixture();

		const overStdio = await serve(fixture, { ...BODY, idempotencyKey: KEY });
		const overHttp = await fixture.call('create', {}, { ...BODY, idempotencyKey: KEY });

		expect(overStdio.status).toBe(201);
		expect(overHttp.status).toBe(200);
		expect(overHttp.body).toMatchObject({ duplicate: true });
	});

	it('a keyless create over stdio is unchanged: 201 and no duplicate field', async () => {
		fixture = await startServerFixture();

		const answer = await serve(fixture, BODY);

		expect(answer.status).toBe(201);
		expect(answer.body).not.toHaveProperty('duplicate');
	});

	it('a key refused by the rules is a 400 answer naming them, never a crash of the process', async () => {
		fixture = await startServerFixture();

		const answer = await serve(fixture, { ...BODY, idempotencyKey: 'short' });

		expect(answer.status).toBe(400);
		expect(JSON.stringify(answer.body)).toContain('8 to 128');
	});
});
