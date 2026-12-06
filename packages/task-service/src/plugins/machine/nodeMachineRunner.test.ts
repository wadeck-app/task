import { EventEmitter } from 'node:events';

import { BackendRejectedError } from '@wadeck-app/task-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MachineCall } from './machineRunner.js';
import {
	MACHINE_STDIN_ARGS,
	createNodeMachineRunner,
	createBatchAllowDetector,
	createStdinDetector,
	helpHasBatchAllow,
	launchOf,
	machineArgs,
	runHelpChannel,
	runHelpHasStdin,
	stdinArgsFor,
} from './nodeMachineRunner.js';
import type { RunnerSpawnOptions, RunningProcess, StdinChannel } from './nodeMachineRunner.js';

const CALL: MachineCall = {
	peer: 'thinkcentre',
	wake: 'auto',
	command: 'task serve -p shop --stdio',
	stdin: '{"method":"GET","path":"/v1/info"}',
	timeoutMs: 1000,
};

class FakeProcess extends EventEmitter {
	readonly stdout = new EventEmitter();
	readonly stderr = new EventEmitter();
	readonly stdin = Object.assign(new EventEmitter(), { ended: undefined as string | undefined, end(data: string) { this.ended = data; } });
	killed = false;
	kill(): void {
		this.killed = true;
	}
}

function harness(): { child: FakeProcess; spawned: Array<{ file: string; args: string[]; options: RunnerSpawnOptions }>; spawn: (...a: [string, string[], RunnerSpawnOptions]) => RunningProcess } {
	const child = new FakeProcess();
	const spawned: Array<{ file: string; args: string[]; options: RunnerSpawnOptions }> = [];
	return {
		child,
		spawned,
		spawn: (file, args, options) => {
			spawned.push({ file, args, options });
			return child as unknown as RunningProcess;
		},
	};
}

afterEach(() => vi.useRealTimers());

// The shape of the real `machine run --help` (the WHOLE help of machine): the entry of run, its continuation lines, the next entry,
// and the allow side that already mentions --stdin once machine ships it (a trap: only the entry of run counts).
const ALLOW_SIDE =
	'  allow a command on a machine (admin machine):\n    machine admin allow <machine> --stdin json --stdin-max 64k --stdin-chars utf8-text -- <command>\n';
const RUN_WITHOUT =
	'  run <machine> [--address <host:port>] [--wake | --no-wake] [--shell cmd|ps|bash|sh] -- <command...>\n                                     run one allowed command on a peer. Without --address the addresses come from the relay\n';
const RUN_WITH =
	'  run <machine> [--address <host:port>] [--wake | --no-wake] [--stdin <file|->] -- <command...>\n                                     run one allowed command on a peer. Without --address the addresses come from the relay\n';
// The help of machine 2026.11.29-248: the declaration flags follow --stdin in the run entry.
const RUN_DECLARED =
	'  run <machine> [--address <host:port>] [--wake | --no-wake] [--stdin <file|-> [--stdin-format text|json --stdin-chars <families> [--stdin-max <n>k]]] -- <command...>\n                                     run one allowed command on a peer. Without --address the addresses come from the relay\n';
const NEXT = '  run-defaults [--on-refusal wait|fail]\n                                     shows what machine run does\n';
const helpOf = (run: string): string => `machine - private network\n\nCommands:\n${ALLOW_SIDE}${run}${NEXT}`;

describe('does the installed machine CLI carry a stdin for run? (read from its local help)', () => {
	it('only the entry of run counts: the allow side naming --stdin is not enough', () => {
		expect(runHelpHasStdin(helpOf(RUN_WITH))).toBe(true);
		expect(runHelpHasStdin(helpOf(RUN_WITHOUT))).toBe(false);
	});

	it('a flag on a continuation line of the run entry counts, one in the NEXT entry does not', () => {
		const wrapped =
			'  run <machine> [--address <host:port>]\n                                     [--stdin <file|->] -- <command...>\n';
		expect(runHelpHasStdin(helpOf(wrapped))).toBe(true);
		expect(runHelpHasStdin(helpOf(RUN_WITHOUT + '  --stdin elsewhere\n'))).toBe(false);
		expect(runHelpHasStdin('machine run - run a command\n  --stdin <file|->\n')).toBe(true);
		expect(runHelpHasStdin('machine run - run a command\n  --shell <s>\n')).toBe(false);
	});

	it('a help of an unknown shape is an error that says so, never "absent"', () => {
		expect(() => runHelpHasStdin('something else entirely\n')).toThrow('no "run <machine>" entry');
	});

	it('tells the three channels apart: no --stdin, --stdin alone (legacy), --stdin with the declaration flags', () => {
		expect(runHelpChannel(helpOf(RUN_WITHOUT))).toBe('absent');
		expect(runHelpChannel(helpOf(RUN_WITH))).toBe('legacy');
		expect(runHelpChannel(helpOf(RUN_DECLARED))).toBe('declared');
		// --stdin-format on the allow side or in another entry does not make the run entry declared
		expect(runHelpChannel(helpOf(RUN_WITH + '  --stdin-format elsewhere\n'))).toBe('legacy');
		expect(runHelpChannel('machine run - run a command\n  --stdin <file|->\n  --stdin-format <text|json>\n')).toBe('declared');
		expect(runHelpChannel('machine run - run a command\n  --shell <s>\n')).toBe('absent');
	});

	function detectorHarness(help: string, now: { t: number }): { spawned: string[][]; detect: () => Promise<StdinChannel> } {
		const spawned: string[][] = [];
		const detect = createStdinDetector({
			platform: 'linux',
			env: { PATH: 'x' },
			now: () => now.t,
			spawn: (_file, args) => {
				spawned.push(args);
				const child = new FakeProcess();
				queueMicrotask(() => {
					child.stdout.emit('data', Buffer.from(help));
					child.emit('close', 0);
				});
				return child as unknown as RunningProcess;
			},
		});
		return { spawned, detect };
	}

	it('runs the LOCAL help once (run --help, no peer) and keeps the declared channel for the process', async () => {
		const h = detectorHarness(helpOf(RUN_DECLARED), { t: 0 });

		expect(await h.detect()).toBe('declared');
		expect(await h.detect()).toBe('declared');

		expect(h.spawned).toEqual([['run', '--help']]);
	});

	it('looks at a missing feature again after a minute (a long-lived process sees an update), not before', async () => {
		const now = { t: 0 };
		const h = detectorHarness(helpOf(RUN_WITHOUT), now);

		expect(await h.detect()).toBe('absent');
		now.t = 59_000;
		expect(await h.detect()).toBe('absent');
		expect(h.spawned).toHaveLength(1);
		now.t = 61_000;
		expect(await h.detect()).toBe('absent');
		expect(h.spawned).toHaveLength(2);
	});

	it('looks at the legacy channel again after a minute too: the update that adds the declaration is seen without a restart', async () => {
		const now = { t: 0 };
		const h = detectorHarness(helpOf(RUN_WITH), now);

		expect(await h.detect()).toBe('legacy');
		now.t = 30_000;
		expect(await h.detect()).toBe('legacy');
		expect(h.spawned).toHaveLength(1);
		now.t = 61_000;
		expect(await h.detect()).toBe('legacy');
		expect(h.spawned).toHaveLength(2);
	});

	it('a machine that is not installed or a silent help is an actionable error, not "absent"', async () => {
		const missing = createStdinDetector({
			platform: 'linux',
			env: {},
			spawn: () => {
				const child = new FakeProcess();
				queueMicrotask(() => child.emit('error', Object.assign(new Error('spawn machine ENOENT'), { code: 'ENOENT' })));
				return child as unknown as RunningProcess;
			},
		});
		await expect(missing()).rejects.toThrow('"machine" is not on the PATH');

		const silent = createStdinDetector({
			platform: 'linux',
			env: {},
			spawn: () => {
				const child = new FakeProcess();
				queueMicrotask(() => child.emit('close', 0));
				return child as unknown as RunningProcess;
			},
		});
		await expect(silent()).rejects.toThrow('printed nothing');
	});
});

describe('a machine CLI without a stdin channel', () => {
	it('is refused before the real run starts, with the next step; nothing is spawned', async () => {
		const h = harness();

		const result = createNodeMachineRunner({ spawn: h.spawn, detectChannel: () => Promise.resolve('absent') }).run(CALL);

		await expect(result).rejects.toBeInstanceOf(BackendRejectedError);
		await expect(result).rejects.toThrow('this machine CLI has no stdin channel for run: `machine run --help` does not list --stdin');
		expect(h.spawned).toHaveLength(0);
	});

	const RAN = JSON.stringify({ exitCode: 0, stdout: 'ok', stderr: '', timedOut: false, truncated: false });

	it('declares the input as a rule with EVERY call when the CLI has the declaration flags: format json, chars utf8-text, max 64k', async () => {
		expect(MACHINE_STDIN_ARGS).toEqual(['--stdin', '-']);
		expect(stdinArgsFor('declared')).toEqual([
			'--stdin',
			'-',
			'--stdin-format',
			'json',
			'--stdin-chars',
			'utf8-text',
			'--stdin-max',
			'64k',
		]);
		const h = harness();
		const run = createNodeMachineRunner({
			spawn: h.spawn,
			platform: 'linux',
			env: {},
			detectChannel: () => Promise.resolve('declared'),
		}).run(CALL);

		await vi.waitFor(() => expect(h.spawned).toHaveLength(1));
		h.child.stdout.emit('data', RAN);
		h.child.emit('close', 0);

		await expect(run).resolves.toMatchObject({ kind: 'ran', exitCode: 0 });
		expect(h.spawned[0]?.args).toEqual([
			'run',
			'thinkcentre',
			'--no-wait',
			'--json',
			'--stdin',
			'-',
			'--stdin-format',
			'json',
			'--stdin-chars',
			'utf8-text',
			'--stdin-max',
			'64k',
			'--',
			'task serve -p shop --stdio',
		]);
		// the request is on the stdin of machine, never among the arguments
		expect(h.child.stdin.ended).toBe(CALL.stdin);
	});

	it('an access request (check run by the user) HOLDS the request: --wait <n>s and --why instead of --no-wait, with the declaration; a legacy CLI stays --no-wait', async () => {
		const approval = { waitSeconds: 120, why: 'task serve for project shop: task strategy check' };
		const held = harness();
		const heldRun = createNodeMachineRunner({
			spawn: held.spawn,
			platform: 'linux',
			env: {},
			detectChannel: () => Promise.resolve('declared'),
		}).run({ ...CALL, approval });

		await vi.waitFor(() => expect(held.spawned).toHaveLength(1));
		held.child.stdout.emit('data', RAN);
		held.child.emit('close', 0);
		await heldRun;

		expect(held.spawned[0]?.args).toEqual([
			'run',
			'thinkcentre',
			'--wait',
			'120s',
			'--why',
			'task serve for project shop: task strategy check',
			'--json',
			'--stdin',
			'-',
			'--stdin-format',
			'json',
			'--stdin-chars',
			'utf8-text',
			'--stdin-max',
			'64k',
			'--',
			'task serve -p shop --stdio',
		]);

		// A legacy CLI would hold a request whose rule was derived from the payload: it never waits.
		const legacy = harness();
		const legacyRun = createNodeMachineRunner({
			spawn: legacy.spawn,
			platform: 'linux',
			env: {},
			detectChannel: () => Promise.resolve('legacy'),
		}).run({ ...CALL, approval });
		await vi.waitFor(() => expect(legacy.spawned).toHaveLength(1));
		legacy.child.stdout.emit('data', RAN);
		legacy.child.emit('close', 0);
		await legacyRun;
		expect(legacy.spawned[0]?.args).toContain('--no-wait');
		expect(legacy.spawned[0]?.args).not.toContain('--wait');
		expect(legacy.spawned[0]?.args).not.toContain('--why');
	});

	it('sends only --stdin - to a legacy machine CLI (the flags would be unknown options) and marks a failure as without declaration', async () => {
		const h = harness();
		const run = createNodeMachineRunner({
			spawn: h.spawn,
			platform: 'linux',
			env: {},
			detectChannel: () => Promise.resolve('legacy'),
		}).run(CALL);

		await vi.waitFor(() => expect(h.spawned).toHaveLength(1));
		h.child.stdout.emit(
			'data',
			JSON.stringify({
				type: 'refused',
				code: 'refused:not-allowed',
				message: 'refused by thinkcentre: not allowed',
				exitCode: null,
				stdout: '',
				stderr: '',
				timedOut: false,
				truncated: false,
			})
		);
		h.child.emit('close', 255);

		await expect(run).resolves.toMatchObject({ kind: 'failed', code: 'refused:not-allowed', inputDeclaration: 'unsupported' });
		expect(h.spawned[0]?.args).toEqual(['run', 'thinkcentre', '--no-wait', '--json', '--stdin', '-', '--', 'task serve -p shop --stdio']);
	});

	it('marks a failure of a declaring call as declared (sent), for the plain-text failure too', async () => {
		const h = harness();
		const run = createNodeMachineRunner({
			spawn: h.spawn,
			platform: 'linux',
			env: {},
			detectChannel: () => Promise.resolve('declared'),
		}).run(CALL);

		await vi.waitFor(() => expect(h.spawned).toHaveLength(1));
		h.child.stderr.emit('data', 'could not connect');
		h.child.emit('close', 255);

		await expect(run).resolves.toMatchObject({ kind: 'failed', stderr: 'could not connect', inputDeclaration: 'sent' });
	});
});

describe('the command line of machine', () => {
	it('is run <peer> --no-wait [--no-wake] [--shell s] --json <stdin args> -- <one command string>, and never holds the request', () => {
		expect(machineArgs(CALL, MACHINE_STDIN_ARGS)).toEqual([
			'run',
			'thinkcentre',
			'--no-wait',
			'--json',
			'--stdin',
			'-',
			'--',
			'task serve -p shop --stdio',
		]);
		expect(machineArgs({ ...CALL, wake: 'never', shell: 'sh' }, MACHINE_STDIN_ARGS)).toEqual([
			'run',
			'thinkcentre',
			'--no-wait',
			'--no-wake',
			'--shell',
			'sh',
			'--json',
			'--stdin',
			'-',
			'--',
			'task serve -p shop --stdio',
		]);
		expect(machineArgs(CALL, MACHINE_STDIN_ARGS).join(' ')).not.toContain('"method"');
	});

	it('starts machine directly elsewhere, and through cmd.exe on Windows (a .cmd shim cannot be spawned directly)', () => {
		expect(launchOf('linux', {}, ['run', 'p'])).toEqual({ file: 'machine', args: ['run', 'p'] });
		expect(launchOf('win32', { ComSpec: 'cmd-from-env.exe' }, ['run', 'p'])).toEqual({
			file: 'cmd-from-env.exe',
			args: ['/d', '/s', '/c', 'machine', 'run', 'p'],
		});
	});
});

describe('the process', () => {
	const configured = { detectChannel: () => Promise.resolve('declared' as const), platform: 'linux' as const, env: { PATH: 'x' } };

	it('is spawned without a shell, the request goes to its stdin, and the JSON result becomes the outcome', async () => {
		const h = harness();
		const run = createNodeMachineRunner({ ...configured, spawn: h.spawn }).run(CALL);
		await vi.waitFor(() => expect(h.spawned).toHaveLength(1));

		h.child.stdout.emit('data', Buffer.from(JSON.stringify({ type: 'result', exitCode: 0, stdout: 'ok', stderr: '', timedOut: false, truncated: false })));
		h.child.emit('close', 0);

		await expect(run).resolves.toEqual({ kind: 'ran', exitCode: 0, stdout: 'ok', stderr: '', timedOut: false, truncated: false });
		expect(h.spawned[0]).toMatchObject({ file: 'machine', options: { shell: false, windowsHide: true } });
		expect(h.child.stdin.ended).toBe(CALL.stdin);
	});

	it('a non-zero exit of the remote command still carries its JSON result', async () => {
		const h = harness();
		const run = createNodeMachineRunner({ ...configured, spawn: h.spawn }).run(CALL);
		await vi.waitFor(() => expect(h.spawned).toHaveLength(1));

		h.child.stdout.emit('data', JSON.stringify({ exitCode: 1, stdout: '', stderr: 'boom', timedOut: false, truncated: false }));
		h.child.emit('close', 1);

		await expect(run).resolves.toMatchObject({ kind: 'ran', exitCode: 1, stderr: 'boom' });
	});

	it('exit 255 is a failure of machine itself: its plain stderr text, not JSON', async () => {
		const h = harness();
		const run = createNodeMachineRunner({ ...configured, spawn: h.spawn }).run(CALL);
		await vi.waitFor(() => expect(h.spawned).toHaveLength(1));

		h.child.stderr.emit('data', '[fail] refused by thinkcentre: not-allowed\n');
		h.child.emit('close', 255);

		await expect(run).resolves.toEqual({
			kind: 'failed',
			stderr: '[fail] refused by thinkcentre: not-allowed\n',
			inputDeclaration: 'sent',
		});
	});

	it('another exit with no JSON result is a failure that quotes what machine said', async () => {
		const h = harness();
		const run = createNodeMachineRunner({ ...configured, spawn: h.spawn }).run(CALL);
		await vi.waitFor(() => expect(h.spawned).toHaveLength(1));

		h.child.stderr.emit('data', 'usage: machine run ...');
		h.child.emit('close', 2);

		const outcome = await run;
		expect(outcome).toMatchObject({ kind: 'failed' });
		expect((outcome as { stderr: string }).stderr).toContain('exit 2 and printed no result');
		expect((outcome as { stderr: string }).stderr).toContain('usage: machine run');
	});

	// The document of a machine with the stdin channel: one JSON for EVERY outcome, with the stable code.
	const refusalDocument = (code: string, extra: Record<string, unknown> = {}): string =>
		JSON.stringify({
			type: 'refused',
			code,
			message: 'the sentence of machine',
			exitCode: null,
			stdout: '',
			stderr: '',
			timedOut: false,
			truncated: false,
			...extra,
		});

	it.each([
		['refused:not-allowed', 'refused', 255],
		['refused:input-not-allowed', 'refused', 255],
		['refused:input-too-large', 'refused', 255],
		['refused:input-chars', 'refused', 255],
		['refused:input-format', 'refused', 255],
		['refused:input-declaration-missing', 'refused', 255],
		['refused:other', 'refused', 255],
		['refused:deny-listed', 'refused', 255],
		['denied', 'refused', 255],
		['target-too-old', 'refused', 255],
		['unreachable', 'error', 255],
		['unknown-machine', 'error', 255],
		['usage', 'error', 2],
		['failed', 'error', 255],
	])('the document with code %s (%s, exit %s) is a failed outcome that carries the code and the sentence', async (code, type, exit) => {
		const h = harness();
		const run = createNodeMachineRunner({ ...configured, spawn: h.spawn }).run(CALL);
		await vi.waitFor(() => expect(h.spawned).toHaveLength(1));

		h.child.stdout.emit('data', refusalDocument(code, { type, reason: 'raw reason' }));
		h.child.stderr.emit('data', 'the same text on stderr');
		h.child.emit('close', exit);

		await expect(run).resolves.toEqual({
			kind: 'failed',
			code,
			stderr: 'the sentence of machine',
			reason: 'raw reason',
			inputDeclaration: 'sent',
		});
	});

	it('a code of a newer machine is carried as is, not rejected', async () => {
		const h = harness();
		const run = createNodeMachineRunner({ ...configured, spawn: h.spawn }).run(CALL);
		await vi.waitFor(() => expect(h.spawned).toHaveLength(1));

		h.child.stdout.emit('data', refusalDocument('something-new', { type: 'error' }));
		h.child.emit('close', 255);

		await expect(run).resolves.toMatchObject({ kind: 'failed', code: 'something-new' });
	});

	it('the timeout code is a timeout, as an error (no answer in time) and as a result (stopped on the peer, output kept)', async () => {
		const first = harness();
		const error = createNodeMachineRunner({ ...configured, spawn: first.spawn }).run(CALL);
		await vi.waitFor(() => expect(first.spawned).toHaveLength(1));
		first.child.stdout.emit('data', refusalDocument('timeout', { type: 'error' }));
		first.child.emit('close', 255);
		await expect(error).resolves.toEqual({ kind: 'timeout' });

		const second = harness();
		const result = createNodeMachineRunner({ ...configured, spawn: second.spawn }).run(CALL);
		await vi.waitFor(() => expect(second.spawned).toHaveLength(1));
		second.child.stdout.emit(
			'data',
			JSON.stringify({ type: 'result', code: 'timeout', message: 'stopped', exitCode: null, stdout: 'partial', stderr: '', timedOut: true, truncated: false })
		);
		second.child.emit('close', 124);
		await expect(result).resolves.toMatchObject({ kind: 'ran', exitCode: null, stdout: 'partial', timedOut: true });
	});

	it('a result with code ok is the answer of the command, whatever its exit code', async () => {
		const h = harness();
		const run = createNodeMachineRunner({ ...configured, spawn: h.spawn }).run(CALL);
		await vi.waitFor(() => expect(h.spawned).toHaveLength(1));

		h.child.stdout.emit(
			'data',
			JSON.stringify({ type: 'result', code: 'ok', message: 'ran', exitCode: 1, stdout: '', stderr: 'boom', timedOut: false, truncated: false })
		);
		h.child.emit('close', 1);

		await expect(run).resolves.toEqual({ kind: 'ran', exitCode: 1, stdout: '', stderr: 'boom', timedOut: false, truncated: false });
	});

	it('a machine that is not installed is an actionable refusal', async () => {
		const h = harness();
		const run = createNodeMachineRunner({ ...configured, spawn: h.spawn }).run(CALL);
		await vi.waitFor(() => expect(h.spawned).toHaveLength(1));

		h.child.emit('error', Object.assign(new Error('spawn machine ENOENT'), { code: 'ENOENT' }));

		await expect(run).rejects.toThrow('"machine" is not on the PATH');
	});

	it('is cut at the time limit: the process is killed and the outcome is a timeout', async () => {
		vi.useFakeTimers();
		const h = harness();
		const run = createNodeMachineRunner({ ...configured, spawn: h.spawn }).run(CALL);
		await vi.waitFor(() => expect(h.spawned).toHaveLength(1));

		await vi.advanceTimersByTimeAsync(1001);

		await expect(run).resolves.toEqual({ kind: 'timeout' });
		expect(h.child.killed).toBe(true);
	});
});

describe('the local detection of machine batch-allow (machine --help, nothing contacted)', () => {
	const HELP_WITH = 'machine - the private network\n\n  run <machine> [flags] -- <command>\n    run a command\n  batch-allow <machine> --manifest <file|->\n    one card for a set of entries\n';
	const HELP_WITHOUT = 'machine - the private network\n\n  run <machine> [flags] -- <command>\n    run a command\n  admin allow <machine> -- <command>\n    allow it (batch-allow is planned)\n';

	function batchHarness(help: string | { error: Error & { code?: string } } | { silent: true }): {
		spawned: string[][];
		detect: () => Promise<import('../kinds.js').BatchAllowSupport>;
	} {
		const spawned: string[][] = [];
		const detect = createBatchAllowDetector({
			platform: 'linux',
			env: { PATH: 'x' },
			spawn: (_file, args) => {
				spawned.push(args);
				const child = new FakeProcess();
				queueMicrotask(() => {
					if (typeof help === 'string') {
						child.stdout.emit('data', Buffer.from(help));
						child.emit('close', 0);
					} else if ('error' in help) {
						child.emit('error', help.error);
					} else {
						child.emit('close', 0);
					}
				});
				return child as unknown as RunningProcess;
			},
		});
		return { spawned, detect };
	}

	it('helpHasBatchAllow reads a command entry of the help, not a mention in the text of another command', () => {
		expect(helpHasBatchAllow(HELP_WITH)).toBe(true);
		expect(helpHasBatchAllow('  machine batch-allow <machine> --manifest -\n')).toBe(true);
		expect(helpHasBatchAllow(HELP_WITHOUT)).toBe(false);
		expect(helpHasBatchAllow('  admin allow ... (see also: unbatch-allow)\n')).toBe(false);
		// a longer name starting with the same letters is another command
		expect(helpHasBatchAllow('  batch-allow-foo <machine>\n')).toBe(false);
	});

	it('available: the help lists it; the local help is read ONCE per process, with no peer in the arguments', async () => {
		const h = batchHarness(HELP_WITH);

		expect(await h.detect()).toEqual({ state: 'available' });
		expect(await h.detect()).toEqual({ state: 'available' });

		expect(h.spawned).toEqual([['--help']]);
	});

	it('absent: the help does not list it (it is only specified); also read once', async () => {
		const h = batchHarness(HELP_WITHOUT);

		expect(await h.detect()).toEqual({ state: 'absent' });
		expect(await h.detect()).toEqual({ state: 'absent' });

		expect(h.spawned).toHaveLength(1);
	});

	it('unreadable: a machine CLI that is not installed says so with the fix, and is looked at again next time', async () => {
		const h = batchHarness({ error: Object.assign(new Error('spawn machine ENOENT'), { code: 'ENOENT' }) });

		const first = await h.detect();
		const second = await h.detect();

		expect(first).toMatchObject({ state: 'unreadable' });
		expect(first.state === 'unreadable' && first.message).toContain('the machine CLI was not found');
		expect(first.state === 'unreadable' && first.fix).toContain('machine --help');
		expect(second.state).toBe('unreadable');
		expect(h.spawned).toHaveLength(2);
	});

	it('unreadable: a help that prints nothing is not "absent"', async () => {
		const h = batchHarness({ silent: true });

		const found = await h.detect();

		expect(found.state).toBe('unreadable');
		expect(found.state === 'unreadable' && found.message).toContain('machine --help');
		expect(found.state === 'unreadable' && found.message).toContain('printed nothing');
	});

	it('the runner exposes the detection to the plugin (injected in tests, never contacting a peer)', async () => {
		const runner = createNodeMachineRunner({ detectBatchAllow: () => Promise.resolve({ state: 'available' }) });

		expect(await runner.detectBatchAllow?.()).toEqual({ state: 'available' });
	});
});
