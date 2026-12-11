import { Readable } from 'node:stream';

import { RemoteTimeoutError } from '@wadeck-app/task-core';

import { serveStdioRequest } from '../../server/stdioServer.js';
import { createTestContext } from '../../testing/testHelpers.js';
import type { TestContext } from '../../testing/testHelpers.js';
import { RemoteBackend } from '../remote/RemoteBackend.js';
import { createMachinePlugin } from './machinePlugin.js';
import type { MachineRunner } from './machineRunner.js';

// The case this feature exists for: `machine run` has no idempotency, so a retry after a LOST answer is a new request that runs again
// on the peer. With a key, the second run finds the task of the first and answers it: one task. The process boundary is the only fake
// (each run is a fresh `task serve --stdio` over the same project, like the real thing).

const KEY = '3f2b6c1e-8d44-4f0a-9a57-0c1d2e3f4a5b';
const INPUT = { title: 'Retry me', status: 'backlog' };

let test: TestContext;
let runs: string[];
/** The runs whose answer is lost (the command ran on the peer, `machine run` timed out before the answer came back). */
let loseNext: number;

beforeEach(() => {
	test = createTestContext();
	runs = [];
	loseNext = 0;
});
afterEach(() => test.cleanup());

async function backend(): Promise<RemoteBackend> {
	const ctx = { ...test.ctx, project: { id: 'ab12cd34', name: 'served', path: test.rootDir } };
	const runner: MachineRunner = {
		async run(call) {
			const request = JSON.parse(call.stdin) as { method: string; path: string };
			runs.push(`${request.method} ${request.path}`);
			const answer = await serveStdioRequest(Readable.from([Buffer.from(call.stdin, 'utf8')]), { ctx });
			if (request.method === 'POST' && loseNext > 0) {
				loseNext--;
				return { kind: 'timeout' };
			}
			return {
				kind: 'ran',
				exitCode: 0,
				stdout: JSON.stringify(answer),
				stderr: '',
				timedOut: false,
				truncated: false,
			};
		},
	};
	const transport = await createMachinePlugin(runner).create({ peer: 'thinkcentre', project: 'served' }, { env: {} });
	return new RemoteBackend({ transport });
}

describe('a keyed create through the machine transport, with a lost answer', () => {
	it('the retry runs the command again on the peer and still creates ONE task, answered as the duplicate', async () => {
		const remote = await backend();
		loseNext = 1;

		const lost = await remote.createKeyed(INPUT, KEY).catch((error: unknown) => error);
		const retried = await remote.createKeyed(INPUT, KEY);

		expect(lost).toBeInstanceOf(RemoteTimeoutError);
		expect(retried.duplicate).toBe(true);
		expect(await test.ctx.store.list()).toHaveLength(1);
		// info once (the first keyed call), then the create twice: the peer ran the command twice, the task exists once
		expect(runs).toEqual(['GET /v1/info', 'POST /v1/tasks', 'POST /v1/tasks']);
	});

	it('without a key the same retry would create a second task: the very case the key is for', async () => {
		const remote = await backend();
		loseNext = 1;

		await remote.create(INPUT).catch(() => undefined);
		await remote.create(INPUT);

		expect(await test.ctx.store.list()).toHaveLength(2);
	});
});
