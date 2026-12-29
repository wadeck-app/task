import { describe, expect, it, vi } from 'vitest';

import { DistributionUnavailableError, WriteOutcomeUnknownError } from '@wadeck-app/task-core';

import { createDistributionClient, distributionManifest } from './product.js';
import type { DistributeCall } from './product.js';

const message = { command: 'task clearType -v 1 -c 0123456789ab -p demo', stdin: '{"id":"a"}' };
const answer = { id: 'op-1', complete: true, machines: [{ machine: 'a', state: 'applied', reason: 'ok' }] };
const sdkError = (code: string, id?: string): Error =>
	Object.assign(new Error(`cause of ${code}`), { code, fix: `fix of ${code}`, ...(id === undefined ? {} : { id }) });

/** A client that claims it can address actors, over a fake of the SDK call: submits, then answers or follows the abort. */
function client(behaviour: DistributeCall) {
	const distribute = vi.fn(behaviour);
	return { distribute, port: createDistributionClient({ distribute, sendsActor: true }) };
}
const submitted: DistributeCall = (_command, options) => {
	options.onSubmitted?.('op-1');
	if (options.signal?.aborted === true) return Promise.reject(sdkError('aborted', 'op-1'));
	return Promise.resolve(answer as never);
};

describe('the client of the installed SDK', () => {
	it('never calls distribute while the SDK cannot address an actor: that would run a shell command everywhere', async () => {
		const distribute = vi.fn(submitted);
		const port = createDistributionClient({ distribute });
		await expect(port.submit(message, { wait: true })).rejects.toThrow(DistributionUnavailableError);
		await expect(port.submit(message, { wait: true })).rejects.toThrow(/has no actor option/);
		expect(distribute).not.toHaveBeenCalled();
		expect(port.check()).toMatchObject([{ name: 'client', status: 'error' }]);
	});

	it('sends the command, the payload and the actor, and waits', async () => {
		const { distribute, port } = client(submitted);
		const seen: string[] = [];
		await expect(port.submit(message, { wait: true, onSubmitted: id => seen.push(id) })).resolves.toEqual({
			kind: 'answered',
			id: 'op-1',
			complete: true,
			machines: [{ machine: 'a', state: 'applied', reason: 'ok' }],
		});
		expect(distribute.mock.calls[0]![0]).toBe(message.command);
		expect(distribute.mock.calls[0]![1]).toMatchObject({ stdin: message.stdin, actor: 'task' });
		expect(seen).toEqual(['op-1']);
	});

	it('without waiting: answers as soon as the daemon took it', async () => {
		const { port } = client(submitted);
		await expect(port.submit(message, { wait: false })).resolves.toEqual({ kind: 'submitted', id: 'op-1' });
	});

	it('without waiting, a failure before the submission stays a failure', async () => {
		const { port } = client(() => Promise.reject(sdkError('daemon-not-running')));
		await expect(port.submit(message, { wait: false })).rejects.toThrow(DistributionUnavailableError);
	});

	it.each([
		'daemon-not-running',
		'daemon-too-old',
		'sdk-too-old',
		'not-allowed',
		'command-too-large',
		'invalid-command',
		'starting',
		'precheck-failed',
		'daemon-auth',
	])('%s before the submission: nothing was submitted, with the fix of the SDK', async code => {
		const { port } = client(() => Promise.reject(sdkError(code)));
		const error = await port.submit(message, { wait: true }).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(DistributionUnavailableError);
		expect((error as DistributionUnavailableError).hint).toContain(`fix of ${code}`);
	});

	it('not allowed: names the step that prints the patterns to sign', async () => {
		const { port } = client(() => Promise.reject(sdkError('not-allowed')));
		const error = (await port
			.submit(message, { wait: true })
			.catch((e: unknown) => e)) as DistributionUnavailableError;
		expect(error.hint).toContain('task storage manifest');
	});

	it.each(['not-decided', 'daemon-lost', 'aborted', 'bad-answer', 'daemon-error', 'some-new-code'])(
		'%s: the outcome is unknown',
		async code => {
			const { port } = client((_c, options) => {
				options.onSubmitted?.('op-1');
				return Promise.reject(sdkError(code, 'op-1'));
			});
			const error = await port.submit(message, { wait: true }).catch((e: unknown) => e);
			expect(error).toBeInstanceOf(WriteOutcomeUnknownError);
			expect((error as WriteOutcomeUnknownError).operationId).toBe('op-1');
		}
	);

	it('lost before an id is known: unknown too, never "nothing was sent"', async () => {
		const { port } = client(() => Promise.reject(new Error('socket hang up')));
		await expect(port.submit(message, { wait: true })).rejects.toThrow(WriteOutcomeUnknownError);
	});
});

describe('allow manifest', () => {
	it('lists one strict pattern per carried operation, for the actor, permanent', () => {
		const manifest = distributionManifest('2027.1.1');
		expect(manifest.v).toBe(1);
		expect(manifest.entries.length).toBeGreaterThan(20);
		expect(manifest.entries.length).toBeLessThanOrEqual(50);
		expect(manifest.entries[0]).toEqual({
			id: 'create',
			text: 'task create -v <schema:int(1,999)> -c <config:hexid(12)> -p <project:name(dot,max=128)>',
			why: 'task: apply "create" on this machine',
			actor: 'task',
			for: 'permanent',
			stdin: { format: 'json', chars: ['utf8-text', 'json'], max: '64k' },
		});
		for (const entry of manifest.entries) {
			expect(entry.id).toMatch(/^[a-z0-9-]{1,40}$/);
			expect(entry.text.length).toBeLessThanOrEqual(512);
		}
		expect(new Set(manifest.entries.map(e => e.id)).size).toBe(manifest.entries.length);
	});
});
