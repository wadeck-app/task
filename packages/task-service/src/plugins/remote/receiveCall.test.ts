import { OperationInputError, TaskNotFoundError } from '@wadeck-app/task-core';
import type { TaskBackend } from '@wadeck-app/task-core';

import { localTransportPlugin } from '../local-transport/localTransportPlugin.js';
import { HOP_LIMIT, OutcomeUnknownError, RemoteHopLimitError, RemoteSchemaError, receiveCall } from './transport.js';
import type { PeerHandle } from './transport.js';

const handle = (backend: Partial<TaskBackend>): PeerHandle => ({
	backend: backend as TaskBackend,
	opened: () => Promise.resolve(backend as TaskBackend),
	settings: () => ({ statuses: [], types: [], priorities: [] }),
	takeNotices: () => [],
	dispose: () => Promise.resolve(),
});
const body = { schema: 1, route: ['alpha'], input: {}, delivery: 'command' };
const never = () => Promise.reject(new Error('the peer must not be opened'));

describe('receiveCall', () => {
	it('refuses another schema number with both and the older node to update', async () => {
		const answer = await receiveCall('beta', 'list', { ...body, schema: 2 }, never);

		expect(answer).toMatchObject({ outcome: 'refused', error: expect.any(RemoteSchemaError) });
		expect((answer as { error: Error }).error.message).toBe(
			'"list": the caller uses schema 2 and the peer "beta" schema 1; update the older node'
		);
	});

	it('refuses an operation it does not know the same way', async () => {
		const answer = await receiveCall('beta', 'fly', body, never);

		expect((answer as { error: Error }).error.message).toContain('update the older node');
	});

	it('refuses a route longer than the hop limit before opening anything', async () => {
		const route = Array.from({ length: HOP_LIMIT + 1 }, (_, n) => `p${n}`);

		const answer = await receiveCall('beta', 'list', { ...body, route }, never);

		expect(answer).toMatchObject({ outcome: 'refused', error: expect.any(RemoteHopLimitError) });
	});

	it('refuses an input outside the catalogue', async () => {
		const answer = await receiveCall('beta', 'get', { ...body, input: { id: 'a', extra: 1 } }, never);

		expect(answer).toMatchObject({ outcome: 'refused', error: expect.any(OperationInputError) });
	});

	it('a peer that cannot be opened is unreachable', async () => {
		const answer = await receiveCall('beta', 'list', body, () => Promise.reject(new Error('no such project')));

		expect(answer).toEqual({ outcome: 'unreachable', reason: 'no such project' });
	});

	it('hands a domain error back as it is', async () => {
		const error = new TaskNotFoundError('a');

		const answer = await receiveCall('beta', 'get', { ...body, input: { id: 'a' } }, () =>
			Promise.resolve(handle({ get: () => Promise.reject(error) }))
		);

		expect(answer).toEqual({ outcome: 'refused', error });
	});
});

describe('the local transport', () => {
	const at = new Date('2027-01-01T10:00:00.000Z');
	const transport = (backend: Partial<TaskBackend>, opened: string[] = []) =>
		localTransportPlugin.create(
			{},
			{
				now: () => at,
				openPeer: peer => {
					opened.push(peer);
					return Promise.resolve(handle(backend));
				},
			}
		);

	it('opens a peer once for the same route and disposes it', async () => {
		const opened: string[] = [];
		const link = await transport({ list: () => Promise.resolve([]) }, opened);

		await link.call('beta', 'list', body);
		await link.call('beta', 'list', body);
		await link.dispose();

		expect(opened).toEqual(['beta']);
	});

	it('a call aborted before it is sent is unreachable and opens nothing', async () => {
		const opened: string[] = [];
		const link = await transport({}, opened);

		const answer = await link.call('beta', 'list', body, { signal: AbortSignal.abort() });

		expect(answer).toEqual({ outcome: 'unreachable', reason: 'cancelled before sending' });
		expect(opened).toEqual([]);
	});

	it('a call aborted after it is sent has an unknown outcome, never a success', async () => {
		const abort = new AbortController();
		const link = await transport({
			list: () => {
				abort.abort();
				return new Promise(() => {});
			},
		});

		const call = link.call('beta', 'list', body, { signal: abort.signal });

		await expect(call).rejects.toThrow(OutcomeUnknownError);
		await expect(call).rejects.toThrow('"list" was sent (2027-01-01T10:00:00.000Z)');
	});
});
