// The real MachineRunner: spawns the `machine` binary (`machine run <peer> ... --json -- <command>`) with the request on its stdin.
// The machine transport (machineTransport.ts) knows no process; this file is the only one that does.
//
// The stdin channel of `machine run` (spec .claude/specs/2026-11-13_machine-network/stdin-input.md of the machine repo, decision 114):
// the allow entry of the peer DECLARES the input (`--stdin json --stdin-max 64k --stdin-chars utf8-text`) and the caller sends it with
// `machine run <peer> --stdin - -- <command>` (`-` = the stdin of this process). A machine older than 2026.11.28-239 does not have it: the
// runner reads the LOCAL `machine run --help` ONCE (no network, nothing is woken) and, when `--stdin` is not in it, REFUSES loudly
// before starting the real run. It never sends the request any other way (argv, a file, an environment variable): that is exactly what
// the machine security model does not allow.
//
// From machine 2026.11.29-248 the CALLER declares the input as a rule (`--stdin-format json --stdin-chars utf8-text --stdin-max 64k`):
// signed with the request, shown in a held request, used verbatim for the allow line it suggests (never derived from the payload).
// It is sent on every call when the help lists `--stdin-format` (harmless for a command that is already allowed); a machine with
// `--stdin` but without it is the LEGACY channel and gets `--stdin -` only.
import { spawn } from 'node:child_process';

import { BackendRejectedError } from '@wadeck-app/task-core';

import type { BatchAllowSupport } from '../kinds.js';
import { RERUN_CHECK, unsupportedVersion, withAccess } from './machineAccess.js';
import { INPUT_DECLARATION_ARGS } from './machineCommand.js';
import type { MachineCall, MachineOutcome, MachineRunner } from './machineRunner.js';

/** The arguments of `machine run` that carry the request: read it from this process's stdin. Detected before use ({@link createStdinDetector}). */
export const MACHINE_STDIN_ARGS: readonly string[] = ['--stdin', '-'];

/**
 * What the installed machine CLI offers for the input of `run`: `absent` (no `--stdin`: refused), `legacy` (`--stdin` only, machine
 * 2026.11.28-239: the allow entry must exist before) or `declared` (`--stdin-format` too, 2026.11.29-248: the caller declares the rule).
 */
export type StdinChannel = 'absent' | 'legacy' | 'declared';

/** The arguments that carry the request for a channel (never asked for `absent`). */
export function stdinArgsFor(channel: Exclude<StdinChannel, 'absent'>): readonly string[] {
	return channel === 'declared' ? [...MACHINE_STDIN_ARGS, ...INPUT_DECLARATION_ARGS] : MACHINE_STDIN_ARGS;
}

/** How long `machine run --help` may take (it is local: it opens no connection). */
const HELP_TIMEOUT_MS = 10_000;
/** A machine CLI without `--stdin` is looked at again after this long, so a long-lived process (the module) sees an update without a restart. */
const ABSENT_RECHECK_MS = 60_000;

/** What the runner keeps of each output stream of `machine` (its own cap on the command output is 1 MiB, JSON-escaped). */
const OUTPUT_CAP = 16 * 1024 * 1024;

export interface RunningProcess {
	stdin: { end(data: string): unknown; on(event: 'error', listener: () => void): unknown };
	stdout: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown };
	stderr: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown };
	once(event: 'close', listener: (code: number | null) => void): unknown;
	once(event: 'error', listener: (error: Error & { code?: string }) => void): unknown;
	kill(): unknown;
}

export interface RunnerSpawnOptions {
	shell: false;
	windowsHide: true;
	env: NodeJS.ProcessEnv;
	stdio: ['pipe', 'pipe', 'pipe'];
}

export type SpawnFn = (file: string, args: string[], options: RunnerSpawnOptions) => RunningProcess;

/** `batch-allow` as a command of the top-level help (an entry line: `batch-allow <machine> ...`, with or without a leading `machine`). */
const BATCH_ALLOW_ENTRY = /^\s*(machine\s+)?batch-allow(\s|$)/m;

export function helpHasBatchAllow(help: string): boolean {
	return BATCH_ALLOW_ENTRY.test(help);
}

/**
 * Whether the machine CLI installed HERE has `batch-allow`, read ONCE per process from its LOCAL `machine --help` (no connection, no peer,
 * nothing woken). A help that cannot be read is `unreadable` with the reason and the fix (never taken as absent) and is read again next time.
 */
export function createBatchAllowDetector(deps: StdinDetectorDeps = {}): () => Promise<BatchAllowSupport> {
	const doSpawn: SpawnFn = deps.spawn ?? ((file, args, options) => spawn(file, args, options) as unknown as RunningProcess);
	const platform = deps.platform ?? process.platform;
	const env = deps.env ?? process.env;
	let known: BatchAllowSupport | undefined;
	return async (): Promise<BatchAllowSupport> => {
		if (known !== undefined) return known;
		try {
			const help = await readLocalHelp(['--help'], { doSpawn, platform, env });
			const found: BatchAllowSupport = { state: helpHasBatchAllow(help) ? 'available' : 'absent' };
			known = found;
			return found;
		} catch (error) {
			const hint = (error as { hint?: unknown }).hint;
			return {
				state: 'unreadable',
				message: error instanceof Error ? error.message : String(error),
				fix: typeof hint === 'string' ? hint : 'Run `machine --help` in this terminal and fix what it reports',
			};
		}
	};
}

let processBatchDetector: (() => Promise<BatchAllowSupport>) | undefined;
function defaultBatchAllowDetector(): Promise<BatchAllowSupport> {
	processBatchDetector ??= createBatchAllowDetector();
	return processBatchDetector();
}

export interface NodeRunnerDeps {
	/** Whether this machine CLI has `batch-allow`. Tests inject it; production reads `machine --help` once per process. */
	detectBatchAllow?: () => Promise<BatchAllowSupport>;
	spawn?: SpawnFn;
	platform?: NodeJS.Platform;
	env?: NodeJS.ProcessEnv;
	/** What the installed machine CLI offers for the input of run. Tests inject it; production reads `machine run --help` once ({@link defaultStdinDetector}). */
	detectChannel?: () => Promise<StdinChannel>;
}

/** The arguments after `machine`. Every text in them was validated by machineCommand.ts; the request is NOT among them. */
export function machineArgs(call: MachineCall, stdinArgs: readonly string[], canHold = false): string[] {
	// A request the peer does not allow yet is refused at once with the entry to create, never held for ten minutes: except for the
	// access request of a check the user runs, which waits (bounded) for the owner of the peer, with the reason it shows.
	const waiting =
		canHold && call.approval !== undefined
			? ['--wait', `${call.approval.waitSeconds}s`, '--why', call.approval.why]
			: ['--no-wait'];
	return [
		'run',
		call.peer,
		...waiting,
		...(call.wake === 'never' ? ['--no-wake'] : []),
		...(call.shell === undefined ? [] : ['--shell', call.shell]),
		'--json',
		...stdinArgs,
		'--',
		call.command,
	];
}

/**
 * How to start `machine` without a shell of our own. Node refuses to spawn a `.cmd` shim directly on Windows, and the machine CLI is
 * installed as one by npm: there it goes through `cmd.exe /d /s /c machine ...`. This is the one place where a shell is in between, and
 * it is safe by construction: every word in the arguments is validated ASCII without metacharacters (machineCommand.ts) and the request
 * travels on stdin, never in the command line.
 */
export function launchOf(
	platform: NodeJS.Platform,
	env: NodeJS.ProcessEnv,
	args: readonly string[]
): { file: string; args: string[] } {
	if (platform === 'win32') {
		return { file: env['ComSpec'] ?? 'cmd.exe', args: ['/d', '/s', '/c', 'machine', ...args] };
	}
	return { file: 'machine', args: [...args] };
}

function text(chunk: Buffer | string): string {
	return typeof chunk === 'string' ? chunk : chunk.toString('utf8');
}

interface MachineDocument {
	/** `result` (the command ran on the peer), `refused` (the peer said no) or `error` (machine itself failed); undefined for a machine older than the stdin channel. */
	type: string | undefined;
	/** The stable code (see MACHINE_RUN_CODES); undefined for a machine older than the stdin channel (its JSON had no code). */
	code: string | undefined;
	message: string | undefined;
	reason: string | undefined;
	exitCode: number | null;
	stdout: string;
	stderr: string;
	timedOut: boolean;
	truncated: boolean;
}

/**
 * The document `machine run --json` printed, or undefined when the text is not one. A machine with the stdin channel prints exactly one
 * for EVERY outcome (a refusal and an unknown machine included, exit code unchanged), with `type`, `code` and `message`; an older one
 * prints it for a command that ran only, without them.
 */
function parseDocument(stdout: string): MachineDocument | undefined {
	let parsed: unknown;
	try {
		parsed = JSON.parse(stdout) as unknown;
	} catch {
		return undefined;
	}
	if (typeof parsed !== 'object' || parsed === null) return undefined;
	const value = parsed as Record<string, unknown>;
	const { exitCode, stdout: out, stderr, timedOut, truncated, type, code, message, reason } = value;
	if (exitCode !== null && typeof exitCode !== 'number') return undefined;
	if (typeof out !== 'string' || typeof stderr !== 'string') return undefined;
	const optionalText = (item: unknown): string | undefined => (typeof item === 'string' ? item : undefined);
	return {
		type: optionalText(type),
		code: optionalText(code),
		message: optionalText(message),
		reason: optionalText(reason),
		exitCode: exitCode as number | null,
		stdout: out,
		stderr,
		timedOut: timedOut === true || code === 'timeout',
		truncated: truncated === true,
	};
}

/** What the document of a run that did NOT run the command says, as the outcome the transport classifies. */
function failureOf(document: MachineDocument): MachineOutcome {
	if (document.code === 'timeout') return { kind: 'timeout' };
	return {
		kind: 'failed',
		stderr: document.message ?? document.reason ?? '',
		...(document.code === undefined ? {} : { code: document.code }),
		...(document.reason === undefined ? {} : { reason: document.reason }),
	};
}

const MACHINE_NOT_FOUND = (): BackendRejectedError =>
	withAccess(
		new BackendRejectedError(
			'remote',
			'machine run',
			'the machine CLI was not found: the command "machine" is not on the PATH of this process',
			'Install the machine CLI (or fix the PATH) so that `machine --help` works in this terminal, then run: task strategy check'
		),
		unsupportedVersion(
			'the machine CLI is not installed on this computer (or not on the PATH of this process): task cannot reach any peer',
			'the user of this computer',
			['machine --help   # must work in this terminal', RERUN_CHECK]
		)
	);

const NO_STDIN_CHANNEL = (): BackendRejectedError =>
	withAccess(
	new BackendRejectedError(
		'remote',
		'machine run',
		'this machine CLI has no stdin channel for run: `machine run --help` does not list --stdin',
		'The request of a task cannot travel in a command line (2048 printable ASCII characters at most), so task refuses instead of guessing. Update machine here (machine cli update; the stdin channel is in 2026.11.28-239 and later); there is nothing to update in task: it looks again by itself within a minute. The peer needs the update too (an older peer answers target-too-old). Until then use another transport for this project'
	),
	unsupportedVersion(
		'the machine CLI installed on this computer is older than the stdin channel (2026.11.28-239): a task request cannot travel through it',
		'the user of this computer',
		['machine cli update', RERUN_CHECK]
	)
	);

const STDIN_FLAG = /(^|[\s[])--stdin\b/;
const DECLARATION_FLAG = /(^|[\s[])--stdin-format\b/;

/** Whether the help text lists `--stdin` for `run` (see {@link runEntryOf}). */
export function runHelpHasStdin(help: string): boolean {
	return STDIN_FLAG.test(runEntryOf(help));
}

/** What the help of `run` offers for the input: `--stdin` and `--stdin-format` (declared), `--stdin` only (legacy), neither (absent). */
export function runHelpChannel(help: string): StdinChannel {
	const entry = runEntryOf(help);
	if (!STDIN_FLAG.test(entry)) return 'absent';
	return DECLARATION_FLAG.test(entry) ? 'declared' : 'legacy';
}

/**
 * The text of the help that describes `run`. `machine run --help` prints the WHOLE help of machine (observed), where `--stdin` also
 * appears on the allow side (`admin allow ... --stdin json`): only the entry of `run` counts (its line and the continuation lines
 * indented deeper). A help dedicated to `machine run` (its first line starts with "machine run") is read whole. Any other shape is an
 * error that says so, never "absent": a format this code does not know must not look like a missing feature.
 */
function runEntryOf(help: string): string {
	const lines = help.split(/\r?\n/);
	const first = lines.find(line => line.trim() !== '');
	if (first !== undefined && /^\s*machine run\b/.test(first)) return help;
	const start = lines.findIndex(line => /^\s*run\s+<machine>/.test(line));
	if (start === -1) {
		throw new BackendRejectedError(
			'remote',
			'machine run',
			'the help of this machine CLI has no "run <machine>" entry, so task cannot tell whether it carries a stdin',
			'Update machine (machine cli update) and task (task cli update); if both are recent, report it to machine-owner with the output of machine run --help'
		);
	}
	const indent = (lines[start] ?? '').search(/\S/);
	const block = [lines[start] ?? ''];
	for (const line of lines.slice(start + 1)) {
		if (line.trim() !== '' && line.search(/\S/) <= indent) break;
		block.push(line);
	}
	return block.join('\n');
}

export interface StdinDetectorDeps {
	spawn?: SpawnFn;
	platform?: NodeJS.Platform;
	env?: NodeJS.ProcessEnv;
	now?: () => number;
}

/** The local help of the machine CLI (`machine <args>`): no connection, nothing woken. Rejects loudly when it cannot be read. */
function readLocalHelp(
args: readonly string[],
deps: { doSpawn: SpawnFn; platform: NodeJS.Platform; env: NodeJS.ProcessEnv }
): Promise<string> {
const { doSpawn, platform, env } = deps;
const label = `machine ${args.join(' ')}`;
	const launch = launchOf(platform, env, args);
	return new Promise<string>((resolve, reject) => {
		let child: RunningProcess;
		try {
			child = doSpawn(launch.file, launch.args, { shell: false, windowsHide: true, env, stdio: ['pipe', 'pipe', 'pipe'] });
		} catch (error) {
			reject(error instanceof Error ? error : new Error(String(error)));
			return;
		}
		let out = '';
		let settled = false;
		const timer = setTimeout(() => {
			if (settled) return;
			settled = true;
			child.kill();
			reject(
				new BackendRejectedError(
					'remote',
					'machine run',
					`\`${label}\` did not answer within ${HELP_TIMEOUT_MS / 1000} s`,
					`Run \`${label}\` in this terminal; if it hangs, fix or reinstall the machine CLI (machine cli self-check), then run: task strategy check`
				)
			);
		}, HELP_TIMEOUT_MS);
		child.stdout.on('data', chunk => {
			out += text(chunk);
		});
		child.stderr.on('data', chunk => {
			out += text(chunk);
		});
		child.stdin.on('error', () => undefined);
		child.once('error', error => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			reject(error.code === 'ENOENT' ? MACHINE_NOT_FOUND() : error);
		});
		child.once('close', code => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			if (out.trim() === '') {
				reject(
					new BackendRejectedError(
						'remote',
						'machine run',
						`\`${label}\` printed nothing (exit ${code === null ? 'killed' : code})`,
						`Run \`${label}\` in this terminal; if it prints nothing, reinstall the machine CLI, then run: task strategy check`
					)
				);
				return;
			}
			resolve(out);
		});
		child.stdin.end('');
	});
}

/**
 * What the installed machine CLI documents for the input of `run` ({@link StdinChannel}), read from its LOCAL help (`machine run --help`: no
 * connection, no peer, nothing woken). `declared` is kept for the life of the process; `absent` and `legacy` are looked at again after a
 * minute, so a long-lived process (the app module) notices an update. A help that cannot be read is an error, never "absent".
 */
export function createStdinDetector(deps: StdinDetectorDeps = {}): () => Promise<StdinChannel> {
	const doSpawn: SpawnFn = deps.spawn ?? ((file, args, options) => spawn(file, args, options) as unknown as RunningProcess);
	const platform = deps.platform ?? process.platform;
	const env = deps.env ?? process.env;
	const now = deps.now ?? Date.now;
	let declared = false;
	let lowerAt: { at: number; channel: StdinChannel } | undefined;
	let pending: Promise<StdinChannel> | undefined;

	const readHelp = (): Promise<StdinChannel> =>
		readLocalHelp(['run', '--help'], { doSpawn, platform, env }).then(help => runHelpChannel(help));

	return async () => {
		if (declared) return 'declared';
		if (lowerAt !== undefined && now() - lowerAt.at < ABSENT_RECHECK_MS) return lowerAt.channel;
		pending ??= readHelp().then(
			found => {
				pending = undefined;
				if (found === 'declared') declared = true;
				else lowerAt = { at: now(), channel: found };
				return found;
			},
			(error: unknown) => {
				pending = undefined;
				throw error;
			}
		);
		return pending;
	};
}

/** One detector for the whole process: the first run looks at the local help, the rest reuse the answer. */
let processDetector: (() => Promise<StdinChannel>) | undefined;
function defaultStdinDetector(): Promise<StdinChannel> {
	processDetector ??= createStdinDetector();
	return processDetector();
}

export function createNodeMachineRunner(deps: NodeRunnerDeps = {}): MachineRunner {
	const doSpawn: SpawnFn = deps.spawn ?? ((file, args, options) => spawn(file, args, options) as unknown as RunningProcess);
	const platform = deps.platform ?? process.platform;
	const env = deps.env ?? process.env;
	const detectChannel = deps.detectChannel ?? defaultStdinDetector;

	return {
		detectBatchAllow: deps.detectBatchAllow ?? defaultBatchAllowDetector,
		async run(call) {
			// Before anything is sent: a machine CLI that cannot carry the request is refused, never worked around.
			const channel = await detectChannel();
			if (channel === 'absent') throw NO_STDIN_CHANNEL();
			const launch = launchOf(platform, env, machineArgs(call, stdinArgsFor(channel), channel === 'declared'));
			// Said on every failure: whether the rule of the input travelled with the request (legacy machine: it did not).
			const inputDeclaration = channel === 'declared' ? 'sent' : 'unsupported';
			return new Promise<MachineOutcome>((resolve, reject) => {
				let child: RunningProcess;
				try {
					child = doSpawn(launch.file, launch.args, {
						shell: false,
						windowsHide: true,
						env,
						stdio: ['pipe', 'pipe', 'pipe'],
					});
				} catch (error) {
					reject(error instanceof Error ? error : new Error(String(error)));
					return;
				}
				let out = '';
				let err = '';
				let settled = false;
				function finish(outcome: MachineOutcome): void {
					if (settled) return;
					settled = true;
					clearTimeout(timer);
					resolve(outcome);
				}
				const timer = setTimeout(() => {
					child.kill();
					finish({ kind: 'timeout' });
				}, call.timeoutMs);
				child.stdout.on('data', chunk => {
					if (out.length < OUTPUT_CAP) out += text(chunk);
				});
				child.stderr.on('data', chunk => {
					if (err.length < OUTPUT_CAP) err += text(chunk);
				});
				// A closed pipe (the process ended before reading its stdin) is told by its exit, not by this error.
				child.stdin.on('error', () => undefined);
				child.once('error', error => {
					if (settled) return;
					settled = true;
					clearTimeout(timer);
					reject(error.code === 'ENOENT' ? MACHINE_NOT_FOUND() : error);
				});
				child.once('close', code => {
					// The document first, whatever the exit code: a machine with the stdin channel tells a refusal or an unknown machine there
					// (exit 255 or 2), with the code the transport acts on.
					const document = parseDocument(out);
					if (document !== undefined) {
						const ran = document.type === 'result' || (document.type === undefined && document.code === undefined);
						if (ran) {
							finish({
								kind: 'ran',
								exitCode: document.exitCode,
								stdout: document.stdout,
								stderr: document.stderr,
								timedOut: document.timedOut,
								truncated: document.truncated,
							});
							return;
						}
						const failure = failureOf(document);
						finish(failure.kind === 'failed' ? { ...failure, inputDeclaration } : failure);
						return;
					}
					if (code === 255) {
						finish({ kind: 'failed', stderr: err, inputDeclaration });
						return;
					}
					finish({
						kind: 'failed',
						stderr: `machine run ended with exit ${code === null ? 'killed' : code} and printed no result: ${err.trim() || out.trim().slice(0, 200)}`,
						inputDeclaration,
					});
				});
				child.stdin.end(call.stdin);
			});
		},
	};
}
