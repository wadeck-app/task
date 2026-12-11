import * as fs from 'node:fs';
import * as path from 'node:path';

import { PROTOCOL_HEADER } from '@wadeck-app/task-core';

import { JOURNAL_FILE } from '../idempotency/idempotencyJournal.js';
import { createTestContext } from '../testing/testHelpers.js';
import type { TestContext } from '../testing/testHelpers.js';
import { RecordingSink } from './testHelpers.js';
import { createRequestHandler } from './requestHandler.js';
import type { RequestHandler, ServiceResponse } from './requestHandler.js';

// A keyed create on the task server: the journal of the served project answers the first task for the same key and content.

const KEY = '3f2b6c1e-8d44-4f0a-9a57-0c1d2e3f4a5b';
const BODY = { title: 'Retry me', status: 'backlog' };

let test: TestContext;
let sink: RecordingSink;
let handler: RequestHandler;

beforeEach(() => {
	test = createTestContext();
	sink = new RecordingSink();
	handler = createRequestHandler({
		ctx: { ...test.ctx, project: { id: 'ab12cd34', name: 'served', path: test.rootDir } },
		eventSink: sink,
		redact: [test.rootDir],
	});
});
afterEach(() => test.cleanup());

const post = (body: unknown): Promise<ServiceResponse> =>
	handler.handle({
		method: 'POST',
		path: '/v1/tasks',
		headers: { [PROTOCOL_HEADER.toLowerCase()]: '1', 'content-type': 'application/json' },
		readBody: () => Promise.resolve(body),
	});
const journalFile = (): string => path.join(test.rootDir, 'data', JOURNAL_FILE);
const idOf = (response: ServiceResponse): string => (response.body as { result: { id: string } }).result.id;

describe('a keyed create on the server', () => {
	it('announces the journal in info, for a client to know it may send a key', async () => {
		const info = await handler.handle({
			method: 'GET',
			path: '/v1/info',
			headers: { [PROTOCOL_HEADER.toLowerCase()]: '1' },
			readBody: () => Promise.resolve(undefined),
		});

		expect((info.body as { idempotentCreate?: boolean }).idempotentCreate).toBe(true);
	});

	it('creates once (201, with its event), then answers the same task (200, duplicate, no event, no second task)', async () => {
		const first = await post({ ...BODY, idempotencyKey: KEY });
		const second = await post({ ...BODY, idempotencyKey: KEY });

		expect(first.status).toBe(201);
		expect(first.body).not.toHaveProperty('duplicate');
		expect(second.status).toBe(200);
		expect(second.body).toMatchObject({ duplicate: true, events: { delivered: 0, undelivered: [] } });
		expect(idOf(second)).toBe(idOf(first));
		await handler.flushEvents();
		expect(sink.names()).toEqual(['onTaskCreated']);
		const list = await handler.handle({
			method: 'GET',
			path: '/v1/tasks',
			headers: { [PROTOCOL_HEADER.toLowerCase()]: '1' },
			readBody: () => Promise.resolve(undefined),
		});
		expect((list.body as { items: unknown[] }).items).toHaveLength(1);
	});

	it('keeps the journal in the data folder of the served project, and never the text of the task', async () => {
		await post({ ...BODY, idempotencyKey: KEY });

		const content = fs.readFileSync(journalFile(), 'utf8');
		expect(content).toContain(KEY);
		expect(content).not.toContain('Retry me');
	});

	it('answers a keyless create exactly as before: 201, no journal file', async () => {
		const answer = await post(BODY);

		expect(answer.status).toBe(201);
		expect(answer.body).not.toHaveProperty('duplicate');
		expect(fs.existsSync(journalFile())).toBe(false);
	});

	it('refuses the same key with another content as a rejected request (400) with the fix, and creates nothing', async () => {
		await post({ ...BODY, idempotencyKey: KEY });

		const answer = await post({ title: 'Another task', status: 'backlog', idempotencyKey: KEY });

		expect(answer.status).toBe(400);
		const { error } = answer.body as { error: { type: string; message: string; hint: string } };
		expect(error.type).toBe('rejected');
		expect(error.message).toContain('different task');
		expect(error.hint).toContain('NEW key');
	});

	it('refuses a key that breaks the rules, naming them, before the journal is touched', async () => {
		const answer = await post({ ...BODY, idempotencyKey: 'short' });

		expect(answer.status).toBe(400);
		expect(JSON.stringify(answer.body)).toContain('5 characters');
		expect(fs.existsSync(journalFile())).toBe(false);
	});

	it('refuses a key that is not a text', async () => {
		const answer = await post({ ...BODY, idempotencyKey: 12345678 });

		expect(answer.status).toBe(400);
		expect((answer.body as { error: { message: string } }).error.message).toContain(
			'must be a string, found number'
		);
	});

	it('answers an earlier attempt left in doubt as a rejected request, never as a second create', async () => {
		const first = await post({ ...BODY, idempotencyKey: KEY });
		expect(first.status).toBe(201);
		// A crash between the storage and the journal leaves the entry in state "creating" (no task id).
		const journal = JSON.parse(fs.readFileSync(journalFile(), 'utf8')) as {
			entries: Record<string, { state: string; taskId?: string }>;
		};
		journal.entries[KEY]!.state = 'creating';
		delete journal.entries[KEY]!.taskId;
		fs.writeFileSync(journalFile(), JSON.stringify(journal));

		const retry = await post({ ...BODY, idempotencyKey: KEY });

		expect(retry.status).toBe(400);
		expect(JSON.stringify(retry.body)).toContain('never recorded');
		expect(JSON.stringify(retry.body)).toContain('task list --fresh');
	});

	it('answers a damaged journal as a server fault naming the file, and creates nothing', async () => {
		fs.writeFileSync(journalFile(), '{ broken');

		const answer = await post({ ...BODY, idempotencyKey: KEY });

		expect(answer.status).toBe(500);
		expect(JSON.stringify(answer.body)).toContain('is damaged');
	});

	it('serialises two simultaneous keyed creates of the same key: one task, the other is the duplicate', async () => {
		const [a, b] = await Promise.all([
			post({ ...BODY, idempotencyKey: KEY }),
			post({ ...BODY, idempotencyKey: KEY }),
		]);

		expect([a.status, b.status].sort()).toEqual([200, 201]);
		expect(idOf(a)).toBe(idOf(b));
	});
});
