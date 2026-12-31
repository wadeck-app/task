import * as fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { DistributionUnavailableError, WriteOutcomeUnknownError } from '@wadeck-app/task-core';

import { createDistributionClient, distributionManifest } from './product.js';
import type { ActorQueuesCall, DistributeCall } from './product.js';

const message = { command: 'task clearType -v 1 -c 0123456789ab -p demo', stdin: '{"id":"a"}' };
const answer = { id: 'op-1', complete: true, machines: [{ machine: 'a', state: 'applied', reason: 'ok' }] };
const sdkError = (code: string, id?: string): Error =>
	Object.assign(new Error(`cause of ${code}`), { code, fix: `fix of ${code}`, ...(id === undefined ? {} : { id }) });

/** The client over a fake of the SDK calls: submits, then answers or follows the abort. */
function client(behaviour: DistributeCall, queues: ActorQueuesCall = () => Promise.resolve([])) {
	const distribute = vi.fn(behaviour);
	return { distribute, port: createDistributionClient({ distribute, actorQueues: queues }) };
}
const submitted: DistributeCall = (_command, options) => {
	options.onSubmitted?.('op-1');
	if (options.signal?.aborted === true) return Promise.reject(sdkError('aborted', 'op-1'));
	return Promise.resolve(answer as never);
};

describe('the client of the installed SDK', () => {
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

	it('keeps which entry is this machine and what a queue is stopped on', async () => {
		const machines = [{ machine: 'a', state: 'blocked', reason: 'lock', blockedOn: 'op-0', self: true }];
		const { port } = client(() => Promise.resolve({ id: 'op-1', complete: false, machines }));
		await expect(port.submit(message, { wait: true })).resolves.toMatchObject({ machines });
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

describe('the size limit of the daemon', () => {
	it('is not judged here: its own answer (size, limit, setting, fix) is passed through', async () => {
		const cause = 'the command is 70000 bytes, the limit is 6000 (log.maxCommandBytes of log-settings.json)';
		const fix = 'send a reference (an id), or raise maxCommandBytes in log-settings.json on this machine';
		const { distribute, port } = client(() =>
			Promise.reject(Object.assign(new Error(cause), { code: 'command-too-large', fix }))
		);
		const big = { command: message.command, stdin: 'x'.repeat(70_000) };
		const error = (await port.submit(big, { wait: true }).catch((e: unknown) => e)) as DistributionUnavailableError;
		expect(error).toBeInstanceOf(DistributionUnavailableError);
		expect(error.message).toContain(cause);
		expect(error.hint).toBe(fix);
		expect(distribute).toHaveBeenCalledTimes(1);
	});
});

describe('queue of the actor on this machine', () => {
	const warnings = (queues: ActorQueuesCall) => client(submitted, queues).port.queueWarnings();
	const queue = (more: object) => () => Promise.resolve([{ actor: 'task', running: false, queued: 3, ...more }]);

	it('blocked: the message, the reason, what waits and the retry command', async () => {
		const [line] = await warnings(
			queue({ phase: 'blocked', head: { id: 'op-7', attempts: 3 }, block: { code: 'x', reason: 'disk\nfull' } })
		);
		expect(line).toMatchObject({ name: 'queue', status: 'warn' });
		expect(line!.text).toContain('BLOCKED on op-7 (disk full), 3 message(s) waiting');
		expect(line!.fix).toContain('machine distribute retry task op-7');
	});

	it('unavailable and an unusable queue file are said too', async () => {
		const [away] = await warnings(queue({ phase: 'unavailable', unavailableReason: 'no registry' }));
		expect(away!.text).toContain('unavailable (no registry)');
		const [broken] = await warnings(queue({ error: 'bad file' }));
		expect(broken!.text).toContain('bad file');
	});

	it('says nothing for a queue at work, or for another actor', async () => {
		expect(await warnings(queue({ phase: 'delivering' }))).toEqual([]);
		expect(
			await warnings(() => Promise.resolve([{ actor: 'flow', running: false, queued: 1, phase: 'blocked' }]))
		).toEqual([]);
	});

	it('a daemon that cannot be asked is an error line with its fix, never silence', async () => {
		const [line] = await warnings(() => Promise.reject(sdkError('daemon-too-old')));
		expect(line).toMatchObject({ name: 'queue', status: 'error', fix: 'fix of daemon-too-old' });
		expect(line!.text).toContain('cause of daemon-too-old');
	});
});

describe('the installed SDK', () => {
	it('is a release that sends to actors: an older one would run the message as a shell command', () => {
		const lock = JSON.parse(
			fs.readFileSync(new URL('../../../../../package-lock.json', import.meta.url), 'utf8')
		) as {
			packages: Record<string, { version: string }>;
		};
		const { version } = lock.packages['node_modules/@wadeck-app/machine-distribute-client']!;
		expect(Number(version.split('-')[1])).toBeGreaterThanOrEqual(709);
	});
});

describe('files of a message', () => {
	const files = { ...message, files: [{ name: 'a.png#alt', bytes: new Uint8Array([1, 2]) }] };

	it('are handed to the SDK as paths that hold the bytes until the daemon took them, then removed', async () => {
		const seen: { name?: string; path: string; bytes: number[] }[] = [];
		const { port } = client((command, options) => {
			for (const a of options.attachments ?? []) seen.push({ ...a, bytes: [...fs.readFileSync(a.path)] });
			return submitted(command, options);
		});
		await port.submit(files, { wait: true });
		expect(seen.map(a => [a.name, a.bytes])).toEqual([['a.png#alt', [1, 2]]]);
		expect(fs.existsSync(seen[0]!.path)).toBe(false);
	});

	it('a message without files names none', async () => {
		const { distribute, port } = client(submitted);
		await port.submit(message, { wait: true });
		expect(distribute.mock.calls[0]![1]).not.toHaveProperty('attachments');
	});

	it.each([
		'daemon-too-old',
		'attachments-need-actor',
		'attachment-invalid',
		'attachments-too-large',
		'attachment-store-full',
		'attachments-unsupported',
	])('%s: nothing was submitted, with the fix of the SDK', async code => {
		const { port } = client(() => Promise.reject(sdkError(code)));
		const error = await port.submit(files, { wait: true }).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(DistributionUnavailableError);
		expect((error as DistributionUnavailableError).hint).toContain(`fix of ${code}`);
	});
});

describe('allow manifest', () => {
	it('files add one entry and change no field of the others', () => {
		const entries = distributionManifest('2027.1.1').entries;
		expect(entries.at(-1)).toMatchObject({
			id: 'add-attachments',
			stdin: { fields: [{ key: 'id', type: { kind: 'name' } }] },
		});
		expect(entries).toHaveLength(25);
		const comment = entries.find(e => e.id === 'add-comment')!;
		expect(comment.stdin.fields.map(field => field.key)).toEqual(['id', 'text', 'author']);
	});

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
			stdin: {
				format: 'json',
				chars: ['utf8-text', 'json'],
				max: '64k',
				fields: [
					{ key: 'title', type: { kind: 'text', max: 65536 } },
					{ key: 'status', type: { kind: 'text', max: 65536 } },
					{ key: 'parentId', type: { kind: 'name' }, optional: true },
					{ key: 'description', type: { kind: 'text', max: 65536 }, optional: true },
					{ key: 'priority', type: { kind: 'text', max: 50 }, optional: true },
					{ key: 'requester', type: { kind: 'text', max: 80 }, optional: true },
					{ key: 'notBefore', type: { kind: 'text', max: 65536 }, optional: true },
					{ key: 'idempotencyKey', type: { kind: 'text', max: 128 }, optional: true },
				],
			},
		});
		for (const entry of manifest.entries) {
			expect(entry.id).toMatch(/^[a-z0-9-]{1,40}$/);
			expect(entry.text.length).toBeLessThanOrEqual(512);
		}
		expect(new Set(manifest.entries.map(e => e.id)).size).toBe(manifest.entries.length);
	});
});

describe('warnings of the delivering layer', () => {
	const warns =
		(atSubmit: string[] | undefined, atResult: string[] | undefined): DistributeCall =>
		(_command, options) => {
			options.onSubmitted?.('op-1', atSubmit);
			if (options.signal?.aborted === true) return Promise.reject(sdkError('aborted', 'op-1'));
			return Promise.resolve({ ...answer, ...(atResult === undefined ? {} : { warnings: atResult }) } as never);
		};

	it.each([true, false])('are told at the submission, once each (wait=%s)', async wait => {
		const { port } = client(warns(['w1', 'w2', 'w1'], ['w1', 'w2']));
		const seen: string[] = [];
		await port.submit(message, { wait, onWarning: w => seen.push(w) });
		expect(seen).toEqual(['w1', 'w2']);
	});

	it('that only the result carries are told too, bounded and without control characters', async () => {
		const { port } = client(warns(undefined, ['line\nbreak']));
		const seen: string[] = [];
		await port.submit(message, { wait: true, onWarning: w => seen.push(w) });
		expect(seen).toEqual(['line break']);
	});
});
