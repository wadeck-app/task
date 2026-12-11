import { createRequestHandler } from '../../server/requestHandler.js';
import type { RequestHandler, ServiceResponse } from '../../server/requestHandler.js';
import { RecordingSink } from '../../server/testHelpers.js';
import { createTestContext } from '../../testing/testHelpers.js';
import type { TestContext } from '../../testing/testHelpers.js';
import type { TransportInstance } from '../kinds.js';
import { RemoteBackend } from './RemoteBackend.js';

// The holder of a claim over the remote strategy: it travels in the body of `claim` when the server says (info.claimHolder) that it keeps
// it; an older server is never sent the key (its strict body check would answer 400) and the answer says the claim has no holder.
// Client and server run in one process; the transport hands the request to the handler (no network).

const NOW = '2026-11-14T10:00:00.000Z';
const END = '2026-11-14T10:30:00.000Z';
const HOLDER = { host: 'box', machineId: 'm1', pid: 4242, sessionId: 's-1' };

let test: TestContext;
let handler: RequestHandler;
let sent: Array<{ method: string; path: string; body: unknown }>;
let answerOf: (request: { method: string; path: string }, answer: ServiceResponse) => ServiceResponse;

function transport(): TransportInstance {
	return {
		baseUrl: 'in-process://box',
		headers: () => ({}),
		describe: () => [],
		dispose: () => Promise.resolve(),
		async fetch(requestPath: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
			const headers: Record<string, string> = {};
			for (const [name, value] of Object.entries(init.headers ?? {})) headers[name.toLowerCase()] = value;
			const body = init.body === undefined ? undefined : (JSON.parse(init.body) as unknown);
			const method = init.method ?? 'GET';
			sent.push({ method, path: requestPath, body });
			const answer = answerOf(
				{ method, path: requestPath },
				await handler.handle({ method, path: requestPath, headers, readBody: () => Promise.resolve(body) })
			);
			return new Response(JSON.stringify(answer.body), { status: answer.status, headers: answer.headers });
		},
	} as unknown as TransportInstance;
}

beforeEach(() => {
	test = createTestContext();
	sent = [];
	answerOf = (_request, answer) => answer;
	handler = createRequestHandler({
		ctx: { ...test.ctx, project: { id: 'ab12cd34', name: 'served', path: test.rootDir } },
		eventSink: new RecordingSink(),
		redact: [test.rootDir],
	});
});
afterEach(() => test.cleanup());

const client = (): RemoteBackend => new RemoteBackend({ transport: transport(), projectName: 'served' });
const claimBody = (): Record<string, unknown> =>
	sent.find(request => request.path.endsWith('/claim'))!.body as Record<string, unknown>;

describe('RemoteBackend.claim with a holder', () => {
	it('asks the server once, sends the holder in the body, and answers the record with it', async () => {
		const backend = client();
		const task = await backend.create({ title: 'Held', status: 'backlog' });

		const result = await backend.claim(task.id, { assignee: 'w1', leaseUntil: END, now: NOW, holder: HOLDER });

		expect(claimBody()['holder']).toEqual(HOLDER);
		expect(sent.filter(request => request.path === '/v1/info')).toHaveLength(1);
		expect(result.task.holder).toEqual(HOLDER);
		expect(result.warnings).toBeUndefined();
		expect((await backend.get(task.id)).holder).toEqual(HOLDER);
	});

	it('a claim with no holder asks nothing more and sends no holder key', async () => {
		const backend = client();
		const task = await backend.create({ title: 'Plain', status: 'backlog' });

		await backend.claim(task.id, { assignee: 'w1', leaseUntil: END, now: NOW });

		expect(claimBody()).not.toHaveProperty('holder');
		expect(sent.filter(request => request.path === '/v1/info')).toHaveLength(0);
	});

	it('an older server (info without claimHolder) is not sent the holder; the claim is written and the answer warns, naming the fix', async () => {
		answerOf = (request, answer) => {
			if (request.path !== '/v1/info') return answer;
			const { claimHolder: _gone, ...old } = answer.body as Record<string, unknown>;
			return { ...answer, body: old };
		};
		const backend = client();
		const task = await backend.create({ title: 'Old server', status: 'backlog' });

		const result = await backend.claim(task.id, { assignee: 'w1', leaseUntil: END, now: NOW, holder: HOLDER });

		expect(claimBody()).not.toHaveProperty('holder');
		// the server decides the time of a claim: only the assignee is the client's to check
		expect(result.task.assignee).toBe('w1');
		expect(result.task.holder).toBeUndefined();
		expect(result.warnings).toHaveLength(1);
		expect(result.warnings![0]).toContain('predates the claim holder');
		expect(result.warnings![0]).toContain('Update task');
	});

	it('the server refuses a holder with an unknown key or a bad pid as an invalid request, writing nothing', async () => {
		const backend = client();
		const task = await backend.create({ title: 'Strict', status: 'backlog' });
		const post = (holder: unknown) =>
			handler.handle({
				method: 'POST',
				path: `/v1/tasks/${task.id}/claim`,
				headers: { 'content-type': 'application/json', 'x-task-protocol': '2' },
				readBody: () => Promise.resolve({ assignee: 'w1', leaseMs: 60_000, holder }),
			});

		expect((await post({ host: 'box', color: 'red' })).status).toBe(400);
		expect((await post({ host: 'box', pid: -3 })).status).toBeGreaterThanOrEqual(400);
		expect((await backend.get(task.id)).assignee).toBeUndefined();
	});
});
