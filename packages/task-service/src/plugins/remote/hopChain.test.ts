import { BackendRejectedError, HOPS_HEADER } from '@wadeck-app/task-core';

import { createRequestHandler } from '../../server/requestHandler.js';
import type { RequestHandler } from '../../server/requestHandler.js';
import { createTestContext } from '../../testing/testHelpers.js';
import type { TestContext } from '../../testing/testHelpers.js';
import type { TransportInstance } from '../kinds.js';
import { RemoteBackend } from './RemoteBackend.js';
import type { RemoteBackendOptions } from './RemoteBackend.js';
import { remotePlugin } from './remotePlugin.js';

// Projects on the remote strategy that point at each other, in ONE process: each "server" is a request handler whose store is a
// RemoteBackend, and its transport calls the next handler directly (no network). What is under test is the hop counter.

interface Node {
	name: string;
	handler: RequestHandler;
	/** The X-Task-Hops each request that reached this node carried. */
	received: Array<string | undefined>;
}

const tests: TestContext[] = [];
afterEach(() => {
	for (const test of tests.splice(0)) test.cleanup();
});

/** A transport that hands the request to `target()` as a server would receive it. */
function handlerTransport(target: () => Node): TransportInstance {
	return {
		baseUrl: 'in-process://node',
		headers: () => ({}),
		describe: () => [],
		dispose: () => Promise.resolve(),
		async fetch(path, init = {}) {
			const node = target();
			const headers: Record<string, string> = {};
			for (const [name, value] of Object.entries(init.headers ?? {})) headers[name.toLowerCase()] = value;
			node.received.push(headers[HOPS_HEADER.toLowerCase()]);
			const body = init.body === undefined ? undefined : (JSON.parse(init.body) as unknown);
			const answer = await node.handler.handle({
				method: init.method ?? 'GET',
				path,
				headers,
				readBody: () => Promise.resolve(body),
			});
			return new Response(JSON.stringify(answer.body), { status: answer.status, headers: answer.headers });
		},
	} as TransportInstance;
}

function newNode(
	name: string,
	store: 'local' | { to: () => Node; backend?: Partial<RemoteBackendOptions> },
	serverMaxHops?: number
): Node {
	const test = createTestContext();
	tests.push(test);
	const backend =
		store === 'local'
			? test.ctx.store
			: new RemoteBackend({ transport: handlerTransport(store.to), projectName: name, ...store.backend });
	return {
		name,
		received: [],
		handler: createRequestHandler({
			ctx: { ...test.ctx, store: backend, project: { name, path: test.rootDir } },
			redact: [test.rootDir],
			...(serverMaxHops === undefined ? {} : { maxHops: serverMaxHops }),
		}),
	};
}

const call = (node: Node, method: string, path: string, hops: number | undefined, body?: unknown) =>
	node.handler.handle({
		method,
		path,
		headers: { 'x-task-protocol': '1', ...(hops === undefined ? {} : { 'x-task-hops': String(hops) }) },
		readBody: () => Promise.resolve(body),
	});

interface WireError {
	error: { message: string; hint: string };
}

describe('a chain of remote projects', () => {
	it('works: a project on a remote project on a local one, reads and writes, each hop counted', async () => {
		const c = newNode('c', 'local');
		const b = newNode('b', { to: () => c });
		const a = newNode('a', { to: () => b });

		const created = await call(a, 'POST', '/v1/tasks', 1, { title: 'Through two hops', status: 'backlog' });
		const listed = await call(a, 'GET', '/v1/tasks', 1);

		expect(created.status).toBe(201);
		expect(JSON.stringify(listed.body)).toContain('Through two hops');
		// a served the request at 1 hop, so it sent 2 to b, and b sent 3 to c: the count crosses the write queue too
		expect(b.received).toEqual(['2', '2']);
		expect(c.received).toEqual(['3', '3']);
	});

	it('a loop A -> B -> A is refused at the limit, naming the project, the limit and the fix', async () => {
		const nodes: Record<string, Node> = {};
		nodes['a'] = newNode('a', { to: () => nodes['b']! });
		nodes['b'] = newNode('b', { to: () => nodes['a']! });

		const answer = await call(nodes['a']!, 'GET', '/v1/tasks', 1);

		expect(answer.status).toBe(400);
		const { error } = answer.body as WireError;
		expect(error.message).toContain('crossed 6 task servers');
		expect(error.message).toContain('allows 5');
		expect(error.message).toContain('remote strategy of project');
		expect(error.hint).toContain('maxHops');
		expect(error.hint).toContain('--max-hops');
		// the caller served at 1, then 4 requests between the two nodes (hops 2 to 5); the sixth is never sent
		expect(nodes['a']!.received.length + nodes['b']!.received.length).toBe(4);
	});

	it('the server side refuses too when its limit is lower than the one of the client', async () => {
		const c = newNode('c', 'local', 2);
		const b = newNode('b', { to: () => c, backend: { maxHops: 10 } }, 10);
		const a = newNode('a', { to: () => b, backend: { maxHops: 10 } }, 10);

		const answer = await call(a, 'GET', '/v1/tasks', 1);

		// a at 1 -> b at 2 -> c at 3 > 2
		expect(answer.status).toBe(400);
		expect(JSON.stringify(answer.body)).toContain('crossed 3 task servers');
		expect(JSON.stringify(answer.body)).toContain('allows 2');
		expect(c.received).toEqual(['3']);
	});

	it('a direct call of a client (no request being served) sends one hop', async () => {
		const c = newNode('c', 'local');
		const direct = new RemoteBackend({ transport: handlerTransport(() => c), maxHops: 1 });

		await direct.list();

		expect(c.received).toEqual(['1']);
	});

	it('a client over its own limit throws before any request leaves, as an error that changed nothing', async () => {
		const c = newNode('c', 'local');
		const b = newNode('b', { to: () => c, backend: { maxHops: 1 } });
		const viaB = new RemoteBackend({ transport: handlerTransport(() => b), maxHops: 1 });

		const outcome = await viaB.list().catch((error: unknown) => error);

		// the direct call is hop 1 (allowed), b serves it and its own call to c would be hop 2 > 1
		expect(outcome).toBeInstanceOf(BackendRejectedError);
		expect(c.received).toEqual([]);
	});
});

describe('the maxHops option of the remote strategy', () => {
	it.each([0, -1, 2.5, '5', null])('refuses %j with what is expected', value => {
		const problem = remotePlugin.validate(
			{ transport: { type: 'plain-http', options: {} }, maxHops: value },
			{ slot: 'strategy' }
		);

		expect(problem).toContain('maxHops: must be a whole number of at least 1');
	});

	it('accepts a whole number of at least 1 and documents the option', () => {
		expect(
			remotePlugin.validate({ transport: { type: 'plain-http', options: {} }, maxHops: 3 }, { slot: 'strategy' })
		).toBeUndefined();
		expect(Object.keys(remotePlugin.describe().options)).toContain('maxHops');
	});
});
