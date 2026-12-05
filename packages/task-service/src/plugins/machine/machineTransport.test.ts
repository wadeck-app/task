import {
	BackendRejectedError,
	MachineUnreachableError,
	RemoteIncompatibleError,
	RemoteTimeoutError,
	RemoteUnauthorizedError,
	RemoteUnreachableError,
} from '@wadeck-app/task-core';
import { describe, expect, it } from 'vitest';

import { MACHINE_INPUT_MAX_BYTES } from './machineCommand.js';
import { createMachineTransport } from './machineTransport.js';
import type { MachineSettings } from './machineTransport.js';
import type { MachineCall, MachineOutcome, MachineRunner } from './machineRunner.js';

const SETTINGS: MachineSettings = {
	peer: 'thinkcentre',
	project: 'shop',
	wake: 'auto',
	timeoutSeconds: 60,
	approvalWaitSeconds: 120,
};

function answer(status: number, body: unknown, headers: Record<string, string> = { 'X-Task-Protocol': '1' }): MachineOutcome {
	return {
		kind: 'ran',
		exitCode: 0,
		stdout: JSON.stringify({ status, headers, body }),
		stderr: '',
		timedOut: false,
		truncated: false,
	};
}

function runnerOf(next: MachineOutcome | ((call: MachineCall) => MachineOutcome)): MachineRunner & { calls: MachineCall[] } {
	const calls: MachineCall[] = [];
	return {
		calls,
		run(call) {
			calls.push(call);
			return Promise.resolve(typeof next === 'function' ? next(call) : next);
		},
	};
}

async function failureOf(promise: Promise<unknown>): Promise<Error & { hint?: string }> {
	try {
		await promise;
	} catch (error) {
		return error as Error & { hint?: string };
	}
	throw new Error('expected a failure');
}

describe('the request that goes to the peer', () => {
	it('is one allow-listed command, with the envelope (and no token) as the stdin', async () => {
		const runner = runnerOf(answer(200, { items: [] }));
		const transport = createMachineTransport(SETTINGS, runner);

		await transport.fetch('/v1/tasks', { method: 'POST', headers: { 'X-Task-Protocol': '2' }, body: '{"title":"T"}' });

		const [call] = runner.calls;
		expect(call).toMatchObject({
			peer: 'thinkcentre',
			wake: 'auto',
			command: 'task serve -p shop --stdio',
			timeoutMs: 60_000,
		});
		expect(JSON.parse(call!.stdin)).toEqual({
			method: 'POST',
			path: '/v1/tasks',
			headers: { 'X-Task-Protocol': '2' },
			body: { title: 'T' },
		});
		expect(call!.stdin).not.toMatch(/authorization|bearer/i);
	});

	it('a read without a body sends no body key, and the protocol header defaults to 1', async () => {
		const runner = runnerOf(answer(200, {}));

		await createMachineTransport(SETTINGS, runner).fetch('/v1/info');

		expect(JSON.parse(runner.calls[0]!.stdin)).toEqual({
			method: 'GET',
			path: '/v1/info',
			headers: { 'X-Task-Protocol': '1' },
		});
	});

	it('passes wake: never and the shell of the peer to the runner', async () => {
		const runner = runnerOf(answer(200, {}));

		await createMachineTransport({ ...SETTINGS, wake: 'never', shell: 'sh' }, runner).fetch('/v1/info');

		expect(runner.calls[0]).toMatchObject({ wake: 'never', shell: 'sh' });
	});

	it('a project name that could inject into the command line stops at creation: no run starts', () => {
		const runner = runnerOf(answer(200, {}));

		expect(() => createMachineTransport({ ...SETTINGS, project: 'shop;rm' }, runner)).toThrow(BackendRejectedError);
		expect(runner.calls).toHaveLength(0);
	});

	it('a body that is not JSON is refused before any run', async () => {
		const runner = runnerOf(answer(200, {}));

		const error = await failureOf(
			createMachineTransport(SETTINGS, runner).fetch('/v1/tasks', { method: 'POST', body: 'not json' })
		);

		expect(error).toBeInstanceOf(BackendRejectedError);
		expect(runner.calls).toHaveLength(0);
	});
});

describe('the answer of the peer', () => {
	it('becomes a fetch-like Response: status, headers and JSON body', async () => {
		const transport = createMachineTransport(SETTINGS, runnerOf(answer(201, { id: 'a1' }, { 'X-Task-Protocol': '2' })));

		const response = await transport.fetch('/v1/tasks', { method: 'POST', body: '{}' });

		expect(response.status).toBe(201);
		expect(response.headers.get('x-task-protocol')).toBe('2');
		expect(await response.json()).toEqual({ id: 'a1' });
	});

	it('an error status of the pipeline comes through as it is (the remote backend decodes it)', async () => {
		const transport = createMachineTransport(
			SETTINGS,
			runnerOf(answer(404, { error: { type: 'not-found', message: 'no task' } }))
		);

		const response = await transport.fetch('/v1/tasks/x');

		expect(response.ok).toBe(false);
		expect(response.status).toBe(404);
	});

	it.each([
		['text that is not JSON', 'oops'],
		['a JSON that is not an envelope', '{"hello":1}'],
		['a status out of range', '{"status":42,"headers":{},"body":null}'],
		['headers that are not texts', '{"status":200,"headers":{"a":1},"body":null}'],
	])('%s is an incompatible server', async (_name, stdout) => {
		const transport = createMachineTransport(
			SETTINGS,
			runnerOf({ kind: 'ran', exitCode: 0, stdout, stderr: '', timedOut: false, truncated: false })
		);

		await expect(transport.fetch('/v1/info')).rejects.toBeInstanceOf(RemoteIncompatibleError);
	});
});

describe('what goes wrong, and the next step it names', () => {
	it('a refusal of an older machine (text only, no code) names the exact allow entry to create on the admin machine', async () => {
		const transport = createMachineTransport(
			{ ...SETTINGS, shell: 'sh' },
			runnerOf({ kind: 'failed', stderr: '[fail] refused by thinkcentre: not-allowed: this command is not in the allow list\n' })
		);

		const error = await failureOf(transport.fetch('/v1/info'));

		expect(error).toBeInstanceOf(RemoteUnauthorizedError);
		expect(error.message).toContain('refused by thinkcentre');
		expect(error.hint).toContain(
			'machine admin allow thinkcentre --shell sh --stdin json --stdin-max 64k --stdin-chars utf8-text -- "task serve -p <p:name> --stdio"'
		);
	});

	it('a peer that does not answer is reported as possibly asleep; wake: never says nothing tried to wake it', async () => {
		const stderr = '[fail] could not connect to any of the 2 address(es) the peer published\n';
		const auto = await failureOf(createMachineTransport(SETTINGS, runnerOf({ kind: 'failed', stderr })).fetch('/v1/info'));
		const never = await failureOf(
			createMachineTransport({ ...SETTINGS, wake: 'never' }, runnerOf({ kind: 'failed', stderr })).fetch('/v1/info')
		);

		expect(auto).toBeInstanceOf(MachineUnreachableError);
		expect(auto).toBeInstanceOf(RemoteUnreachableError);
		expect(auto.hint).toContain('Wake-on-LAN');
		expect(never.hint).toContain('wake: never');
		expect(never.hint).toContain('machine wake thinkcentre');
	});

	it('"no answer" is unreachable too; an unknown machine is a configuration mistake (machine list), any other failure keeps its first line with a ping hint', async () => {
		const silent = await failureOf(
			createMachineTransport(SETTINGS, runnerOf({ kind: 'failed', stderr: 'no answer from 10.0.0.2:47921 within 3000 ms' })).fetch('/v1/info')
		);
		const other = await failureOf(
			createMachineTransport(SETTINGS, runnerOf({ kind: 'failed', stderr: 'unknown machine "thinkcentre"\nmore' })).fetch('/v1/info')
		);

		expect(silent.hint).toContain('Wake-on-LAN');
		expect(other).toBeInstanceOf(MachineUnreachableError);
		expect(other.message).toContain('unknown machine "thinkcentre"');
		expect(other.message).not.toContain('more');
		expect(other.hint).toContain('machine list');
		expect(other.hint).not.toContain('machine ping');

		const odd = await failureOf(
			createMachineTransport(SETTINGS, runnerOf({ kind: 'failed', stderr: 'something odd happened\nmore' })).fetch('/v1/info')
		);
		expect(odd.message).toContain('something odd happened');
		expect(odd.hint).toContain('machine ping thinkcentre');
	});

	it('our own timeout and the timeout of machine run are both a RemoteTimeoutError; a write says it may have been applied', async () => {
		const ours = await failureOf(createMachineTransport(SETTINGS, runnerOf({ kind: 'timeout' })).fetch('/v1/info'));
		const theirs = await failureOf(
			createMachineTransport(
				SETTINGS,
				runnerOf({ kind: 'ran', exitCode: null, stdout: '', stderr: '', timedOut: true, truncated: false })
			).fetch('/v1/tasks', { method: 'POST', body: '{}' })
		);

		expect(ours).toBeInstanceOf(RemoteTimeoutError);
		expect(theirs).toBeInstanceOf(RemoteTimeoutError);
		expect(theirs.hint).toContain('may have been applied');
	});

	it('an answer cut at 1 MiB asks for a smaller page on a read, and warns about the lost answer on a write', async () => {
		const cut: MachineOutcome = { kind: 'ran', exitCode: 0, stdout: '{"sta', stderr: '', timedOut: false, truncated: true };

		const read = await failureOf(createMachineTransport(SETTINGS, runnerOf(cut)).fetch('/v1/tasks'));
		const write = await failureOf(createMachineTransport(SETTINGS, runnerOf(cut)).fetch('/v1/tasks', { method: 'POST', body: '{}' }));

		expect(read).toBeInstanceOf(BackendRejectedError);
		expect(read.hint).toContain('smaller page');
		expect(write.hint).toContain('may have been applied');
	});

	it('a task that exits non-zero on the peer is unreachable, with its stderr and what to check there', async () => {
		const transport = createMachineTransport(
			SETTINGS,
			runnerOf({ kind: 'ran', exitCode: 1, stdout: '', stderr: 'Error: project "shop" is not registered\n', timedOut: false, truncated: false })
		);

		const error = await failureOf(transport.fetch('/v1/info'));

		expect(error).toBeInstanceOf(MachineUnreachableError);
		expect(error.message).toContain('exited 1 on thinkcentre');
		expect(error.message).toContain('project "shop" is not registered');
		expect(error.hint).toContain('task -v');
	});

	it('never puts the content of the request in an error or a hint', async () => {
		const secret = 'SECRET-COMMENT-TEXT-123';
		const outcomes: MachineOutcome[] = [
			{ kind: 'failed', stderr: 'refused by thinkcentre: not allowed' },
			{ kind: 'failed', stderr: 'could not connect' },
			{ kind: 'timeout' },
			{ kind: 'ran', exitCode: 3, stdout: '', stderr: 'boom', timedOut: false, truncated: false },
			{ kind: 'ran', exitCode: 0, stdout: '{', stderr: '', timedOut: false, truncated: true },
			{ kind: 'ran', exitCode: 0, stdout: 'garbage', stderr: '', timedOut: false, truncated: false },
		];

		for (const outcome of outcomes) {
			const error = await failureOf(
				createMachineTransport(SETTINGS, runnerOf(outcome)).fetch('/v1/tasks', {
					method: 'POST',
					body: JSON.stringify({ title: secret }),
				})
			);

			expect(`${error.message} ${error.hint ?? ''}`).not.toContain(secret);
		}
	});
});

describe('the code of the machine run --json document is the classifier', () => {
	const ENTRY = 'machine admin allow thinkcentre --stdin json --stdin-max 64k --stdin-chars utf8-text -- "task serve -p <p:name> --stdio"';
	const coded = (code: string, stderr = 'the sentence of machine'): MachineOutcome => ({ kind: 'failed', code, stderr });
	const fail = (outcome: MachineOutcome, method = 'GET') =>
		failureOf(createMachineTransport(SETTINGS, runnerOf(outcome)).fetch('/v1/tasks', method === 'GET' ? {} : { method, body: '{}' }));

	it.each([
		['refused:not-allowed', 'does not contain this command'],
		['refused:input-not-allowed', 'declares no input'],
		['refused:input-too-large', '--stdin-max'],
		['refused:input-chars', '--stdin-chars utf8-text'],
		['denied', 'denied the request'],
	])('%s is a refusal that names the allow entry (text: %s)', async (code, cause) => {
		const error = await fail(coded(code, 'whatever machine says'));

		expect(error).toBeInstanceOf(RemoteUnauthorizedError);
		expect(error.message).toContain('whatever machine says');
		expect(`${error.message} ${error.hint ?? ''}`).toContain(cause);
		expect(error.hint).toContain(ENTRY);
		expect(error.hint).toContain('machine allowed thinkcentre');
	});

	it('input-not-allowed says to withdraw the entry that has no input first', async () => {
		const error = await fail(coded('refused:input-not-allowed'));

		expect(error.hint).toContain('machine admin allow thinkcentre --list');
		expect(error.hint).toContain('machine admin allow thinkcentre --remove --index <n>');
		expect(error.hint).toContain(ENTRY);
	});

	it('input-format is a bug of the caller, not an allow-list matter, and quotes machine', async () => {
		const error = await fail(coded('refused:input-format', 'not strict JSON'));

		expect(error).toBeInstanceOf(RemoteUnauthorizedError);
		expect(error.message).toContain('not strict JSON');
		expect(error.hint).toContain('bug of the caller');
		expect(error.hint).not.toContain('machine admin allow');
	});

	it('refused:input-declaration-missing is a version mismatch (this transport declares the input itself): no allow entry, both updates named', async () => {
		const error = await fail(coded('refused:input-declaration-missing', 'declare the input: --stdin-format'));

		expect(error).toBeInstanceOf(RemoteUnauthorizedError);
		expect(error.message).toContain('declare the input: --stdin-format');
		expect(error.hint).toContain('mismatch');
		expect(error.hint).toContain('machine cli update');
		expect(error.hint).toContain('task cli update');
		expect(error.hint).not.toContain('machine admin allow');
	});

	it('a refusal from a machine CLI that sent no input declaration says to update it, so that a first request can be held', async () => {
		const legacy = (code: string): MachineOutcome => ({ kind: 'failed', code, stderr: 'refused', inputDeclaration: 'unsupported' });
		const sent = (code: string): MachineOutcome => ({ kind: 'failed', code, stderr: 'refused', inputDeclaration: 'sent' });

		for (const code of ['refused:not-allowed', 'refused:input-not-allowed']) {
			const old = await fail(legacy(code));
			const current = await fail(sent(code));

			expect(old.hint).toContain('predates the input declaration');
			expect(old.hint).toContain('machine cli update');
			expect(old.hint).toContain(ENTRY);
			expect(current.hint).not.toContain('predates the input declaration');
			expect(current.hint).toContain(ENTRY);
		}
	});

	it('the entry is a typed template: one entry covers every project of the peer, with the (dot) form for a project with a dot', async () => {
		const plain = await fail(coded('refused:not-allowed'));
		const dotted = await failureOf(
			createMachineTransport({ ...SETTINGS, project: 'my.app' }, runnerOf(coded('refused:not-allowed'))).fetch('/v1/tasks')
		);

		expect(plain.hint).toContain('"task serve -p <p:name> --stdio"');
		expect(plain.hint).toContain('covers every project of the peer');
		expect(dotted.hint).toContain('"task serve -p <p:name(dot)> --stdio"');
	});

	it('refused:other quotes the reason and points at machine requests, without an allow entry', async () => {
		const error = await fail(coded('refused:other', 'rate-limited: slow down'));

		expect(error).toBeInstanceOf(RemoteUnauthorizedError);
		expect(error.message).toContain('rate-limited: slow down');
		expect(error.hint).toContain('machine requests');
		expect(error.hint).not.toContain('machine admin allow');
	});

	it('refused:deny-listed shows the text of the target whole, offers no allow entry and says only the owner can lift the block', async () => {
		const sentence = 'blocked entry 3 "task serve -p <p:name> --stdio": reason: maintenance window\nsecond line of the target';
		const error = await fail(coded('refused:deny-listed', sentence));

		expect(error).toBeInstanceOf(RemoteUnauthorizedError);
		expect(error.message).toContain(sentence);
		expect(error.hint).toBe(
			'The owner of that machine blocked this command in its allow list (`machine allowed` there lists the Blocked entries); only the owner can remove the block'
		);
		expect(`${error.message} ${error.hint}`).not.toContain('machine admin allow');
		expect(`${error.message} ${error.hint}`).not.toContain('then retry');
	});

	it('refused:deny-listed without any text still names the code, never an empty message', async () => {
		const error = await fail(coded('refused:deny-listed', '  '));

		expect(error).toBeInstanceOf(RemoteUnauthorizedError);
		expect(error.message).toContain('refused:deny-listed');
	});

	it('a code of a newer machine than this transport is still quoted with the code, never a crash', async () => {
		const error = await fail(coded('refused:something-new', 'a new refusal'));

		expect(error).toBeInstanceOf(MachineUnreachableError);
		expect(error.message).toContain('a new refusal');
		expect(error.hint).toContain('refused:something-new');
	});

	it('target-too-old says both causes (an old machine there, or a damaged request) and the fix machine cli update', async () => {
		const error = await fail(coded('target-too-old', 'malformed'));

		expect(error).toBeInstanceOf(MachineUnreachableError);
		expect(error.hint).toContain('machine cli update');
		expect(error.hint).toContain('damaged');
		expect(error.hint).toContain('nothing ran');
	});

	it('unreachable is the asleep hint, and wake: never says nothing tried to wake it', async () => {
		const auto = await fail(coded('unreachable', 'no answer'));
		const never = await failureOf(
			createMachineTransport({ ...SETTINGS, wake: 'never' }, runnerOf(coded('unreachable', 'no answer'))).fetch('/v1/info')
		);

		expect(auto).toBeInstanceOf(MachineUnreachableError);
		expect(auto.hint).toContain('Wake-on-LAN');
		expect(never.hint).toContain('wake: never');
	});

	it('unknown-machine is a configuration mistake: machine list, never a ping', async () => {
		const error = await fail(coded('unknown-machine', 'unknown machine "thinkcentre" (known: box)'));

		expect(error).toBeInstanceOf(MachineUnreachableError);
		expect(error.message).toContain('known: box');
		expect(error.hint).toContain('machine list');
		expect(error.hint).not.toContain('machine ping');
	});

	it('a timeout code is a RemoteTimeoutError of the right kind', async () => {
		const read = await fail(coded('timeout'));
		const write = await fail(coded('timeout'), 'POST');

		expect(read).toBeInstanceOf(RemoteTimeoutError);
		expect(write.hint).toContain('may have been applied');
	});

	it.each([['usage', 'unknown option --stdinn'], ['failed', 'the daemon is down'], ['a-code-of-the-future', 'new case']])(
		'%s is quoted with the code and a ping hint, never a crash',
		async (code, text) => {
			const error = await fail(coded(code, text));

			expect(error).toBeInstanceOf(MachineUnreachableError);
			expect(error.message).toContain(text);
			expect(error.hint).toContain(`(code ${code})`);
			expect(error.hint).toContain('machine ping thinkcentre');
		}
	);

	it('the code wins over the words: a refusal text that says "unreachable" is still a refusal', async () => {
		const error = await fail(coded('refused:not-allowed', 'refused: the peer said unreachable things'));

		expect(error).toBeInstanceOf(RemoteUnauthorizedError);
	});

	it('without a code (an older machine) the words still classify, as before', async () => {
		const error = await fail({ kind: 'failed', stderr: 'could not connect to any address' });

		expect(error).toBeInstanceOf(MachineUnreachableError);
		expect(error.hint).toContain('Wake-on-LAN');
	});
});

describe('the instance', () => {
	it('describes the peer, the project, the command, the wake policy and the allow entry', () => {
		const lines = createMachineTransport(SETTINGS, runnerOf(answer(200, {}))).describe();

		expect(lines.join('\n')).toContain('peer: thinkcentre');
		expect(lines.join('\n')).toContain('project on the peer: shop');
		expect(lines.join('\n')).toContain('task serve -p shop --stdio');
		expect(lines.join('\n')).toContain('nothing pings or polls');
		expect(lines.join('\n')).toContain('machine admin allow thinkcentre --stdin json --stdin-max 64k');
	});

	it('its address names the peer and the project (the host of an error is the peer)', () => {
		expect(createMachineTransport(SETTINGS, runnerOf(answer(200, {}))).baseUrl).toBe('machine://thinkcentre/shop');
		expect(RemoteUnreachableError.hostOf('machine://thinkcentre/shop')).toBe('thinkcentre');
	});

	it('refuses any use once disposed', async () => {
		const runner = runnerOf(answer(200, {}));
		const transport = createMachineTransport(SETTINGS, runner);

		await transport.dispose();

		await expect(transport.fetch('/v1/info')).rejects.toThrow('was closed');
		expect(runner.calls).toHaveLength(0);
	});
});

// One accented letter (two bytes in UTF-8), made from its code so that this file stays free of non-English characters.
const E_ACUTE = String.fromCharCode(0xe9);

describe('the size of the request (the first machine carries at most 64 KiB of input per call)', () => {
	/** A POST whose whole stdio envelope is exactly `bytes` bytes of UTF-8 once serialized. */
	function envelopeSized(filler: string, bytes: number): { body: string; stdinBytes: number } {
		const make = (text: string): string => JSON.stringify({ title: text });
		const probe = {
			method: 'POST',
			path: '/v1/tasks',
			headers: { 'X-Task-Protocol': '1', 'X-Test': '' },
		};
		const overhead = (text: string): number =>
			Buffer.byteLength(JSON.stringify({ ...probe, body: JSON.parse(make(text)) }), 'utf8');
		const fillerBytes = Buffer.byteLength(filler, 'utf8');
		const base = overhead('');
		const count = Math.floor((bytes - base) / fillerBytes);
		const text = filler.repeat(count);
		return { body: make(text), stdinBytes: overhead(text) };
	}

	async function send(body: string): Promise<{ runner: ReturnType<typeof runnerOf>; stdinBytes: number }> {
		const runner = runnerOf(answer(201, { ok: true }));
		const transport = createMachineTransport(SETTINGS, runner);
		await transport
			.fetch('/v1/tasks', { method: 'POST', headers: { 'X-Test': '' }, body })
			.catch((error: unknown) => {
				throw error;
			});
		return { runner, stdinBytes: Buffer.byteLength(runner.calls[0]!.stdin, 'utf8') };
	}

	it('a request of exactly 64 KiB is sent, one byte more is refused before anything runs', async () => {
		expect(MACHINE_INPUT_MAX_BYTES).toBe(65_536);
		const exact = envelopeSized('a', MACHINE_INPUT_MAX_BYTES);
		expect(exact.stdinBytes).toBe(MACHINE_INPUT_MAX_BYTES);

		const sent = await send(exact.body);
		expect(sent.stdinBytes).toBe(MACHINE_INPUT_MAX_BYTES);

		const over = JSON.stringify({ title: 'a'.repeat(JSON.parse(exact.body).title.length + 1) });
		const runner = runnerOf(answer(201, { ok: true }));
		const error = await failureOf(
			createMachineTransport(SETTINGS, runner).fetch('/v1/tasks', { method: 'POST', headers: { 'X-Test': '' }, body: over })
		);

		expect(error).toBeInstanceOf(BackendRejectedError);
		expect(error.message).toContain(`${MACHINE_INPUT_MAX_BYTES + 1} bytes`);
		expect(error.message).toContain('65536 bytes');
		expect(error.hint).toContain('--stdin-max');
		expect(runner.calls).toHaveLength(0);
	});

	it('counts UTF-8 BYTES, not characters: an accent is two, so fewer accented characters fit', async () => {
		const accents = envelopeSized(E_ACUTE, MACHINE_INPUT_MAX_BYTES);
		const characters = (JSON.parse(accents.body) as { title: string }).title.length;
		expect(characters).toBeLessThan(MACHINE_INPUT_MAX_BYTES / 2 + 1);
		expect(accents.stdinBytes).toBeLessThanOrEqual(MACHINE_INPUT_MAX_BYTES);
		expect(accents.stdinBytes).toBeGreaterThan(MACHINE_INPUT_MAX_BYTES - 2);

		const sent = await send(accents.body);
		expect(sent.stdinBytes).toBe(accents.stdinBytes);

		// The same number of CHARACTERS as ASCII would be half the bytes; one more accent crosses the cap.
		const over = JSON.stringify({ title: E_ACUTE.repeat(characters + 1) });
		const runner = runnerOf(answer(201, { ok: true }));
		const error = await failureOf(
			createMachineTransport(SETTINGS, runner).fetch('/v1/tasks', { method: 'POST', headers: { 'X-Test': '' }, body: over })
		);

		expect(error).toBeInstanceOf(BackendRejectedError);
		expect(runner.calls).toHaveLength(0);
	});

	it('the refusal never contains the content of the request', async () => {
		const secret = 'SECRET-COMMENT-TEXT';
		const runner = runnerOf(answer(201, { ok: true }));

		const error = await failureOf(
			createMachineTransport(SETTINGS, runner).fetch('/v1/tasks', {
				method: 'POST',
				body: JSON.stringify({ title: secret + 'x'.repeat(MACHINE_INPUT_MAX_BYTES) }),
			})
		);

		expect(`${error.message} ${error.hint ?? ''}`).not.toContain(secret);
	});
});

describe('the access request of a check the user runs (D32)', () => {
	const NOT_ALLOWED: MachineOutcome = {
		kind: 'failed',
		code: 'refused:not-allowed',
		stderr: 'refused by thinkcentre: not-listed; waited 2m, nobody answered',
		inputDeclaration: 'sent',
	};

	it('an ordinary operation never asks for access: no approval field on the call', async () => {
		const runner = runnerOf(answer(200, {}));

		await createMachineTransport(SETTINGS, runner).fetch('/v1/info');

		expect(runner.calls[0]).not.toHaveProperty('approval');
		expect(runner.calls[0]?.timeoutMs).toBe(60_000);
	});

	it('with the access request: the call carries the wait and the reason, the time limit leaves the wait out of the command time, and the user is told once BEFORE the call', async () => {
		const said: string[] = [];
		const runner = runnerOf(call => {
			expect(said).toHaveLength(1);
			expect(call.approval).toBeDefined();
			return answer(200, {});
		});
		const transport = createMachineTransport(SETTINGS, runner, { progress: line => said.push(line) });

		await transport.fetch('/v1/info');
		await transport.fetch('/v1/info');

		expect(runner.calls[0]).toMatchObject({
			approval: { waitSeconds: 120, why: 'task serve for project shop: task strategy check' },
			timeoutMs: 60_000 + 120_000,
		});
		expect(said).toHaveLength(1);
		const line = said[0]!;
		expect(line).toContain('waits up to 120 s');
		expect(line).toContain('machine requests');
		expect(line).toContain('thinkcentre');
		expect(line).toContain('--stdin-format json --stdin-chars utf8-text --stdin-max 64k');
		expect(line).toContain('task serve for project shop: task strategy check');
	});

	it('the wait of the setting is the wait of the call', async () => {
		const runner = runnerOf(answer(200, {}));

		await createMachineTransport({ ...SETTINGS, approvalWaitSeconds: 45 }, runner, { progress: () => undefined }).fetch(
			'/v1/info'
		);

		expect(runner.calls[0]?.approval?.waitSeconds).toBe(45);
	});

	it('nobody approved: the refusal says the held request ended after the wait and names both ways out', async () => {
		const runner = runnerOf(NOT_ALLOWED);
		const error = await failureOf(
			createMachineTransport(SETTINGS, runner, { progress: () => undefined }).fetch('/v1/info')
		);

		expect(error).toBeInstanceOf(RemoteUnauthorizedError);
		expect(error.message).toContain('nobody answered');
		expect(error.hint).toContain('nobody approved the held request within 120 s');
		expect(error.hint).toContain('task strategy check again');
		expect(error.hint).toContain('machine admin allow thinkcentre');
		expect(error.hint).toContain('<p:name>');
	});

	it('the owner denied it: the existing mapping names the owner and the entry', async () => {
		const runner = runnerOf({ kind: 'failed', code: 'denied', stderr: 'denied by the owner of thinkcentre', inputDeclaration: 'sent' });
		const error = await failureOf(
			createMachineTransport(SETTINGS, runner, { progress: () => undefined }).fetch('/v1/info')
		);

		expect(error).toBeInstanceOf(RemoteUnauthorizedError);
		expect(error.hint).toContain('denied the request');
	});

	it('a legacy machine CLI never held the request: the refusal does not claim a wait', async () => {
		const runner = runnerOf({ ...NOT_ALLOWED, inputDeclaration: 'unsupported', stderr: 'refused by thinkcentre: not-listed' });
		const error = await failureOf(
			createMachineTransport(SETTINGS, runner, { progress: () => undefined }).fetch('/v1/info')
		);

		expect(error.hint).not.toContain('nobody approved');
		expect(error.hint).toContain('machine cli update');
	});

	it('says in `strategy show` which command holds a request and for how long', () => {
		const lines = createMachineTransport(SETTINGS, runnerOf(answer(200, {}))).describe();

		expect(lines.join('\n')).toContain('only `task strategy check` holds a request');
		expect(lines.join('\n')).toContain('120 s');
	});
});
