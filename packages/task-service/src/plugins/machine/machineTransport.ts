// The instance of the `machine` transport: one request = one `machine run <peer> -- task serve -p <project> --stdio`, the request as
// the stdio envelope on its stdin, the answer envelope on its stdout (the pipeline of `task serve --stdio`, stdioServer.ts). It never
// parses protocol payloads beyond the envelope; the remote backend does. There is no token: `machine` authenticates the peer and an
// admin allowed this exact command (threat T19). Nothing probes the peer: no ping, no poll, no keep-alive; a peer asleep is woken only
// by `machine run` itself, for a real operation, and not at all with `wake: never`.
//
// Failures are told with a next step (the allow entry to create, the peer that may be asleep, the page size). The content of a request
// is never put in an error or a log.
import {
	BackendRejectedError,
	MachineUnreachableError,
	PROTOCOL_HEADER,
	PROTOCOL_MIN,
	PROTOCOL_VERSION,
	RemoteIncompatibleError,
	RemoteTimeoutError,
	RemoteUnauthorizedError,
} from '@wadeck-app/task-core';

import type { AccessAdvice, AccessRequestContext, TransportInstance } from '../kinds.js';
import { MACHINE_INPUT_MAX_BYTES, allowEntryText, approvalWhy, serveCommand } from './machineCommand.js';
import type { MachineShell } from './machineCommand.js';
import {
	RERUN_CHECK,
	needsEntry,
	refusedByOwner,
	unknownFailure,
	unknownPeer,
	unreachable as unreachableAdvice,
	unsupportedVersion,
	waitingApproval,
	withAccess,
} from './machineAccess.js';
import type { AccessContext } from './machineAccess.js';
import { classifyMachineFailure, firstLine } from './machineRunner.js';
import type { MachineOutcome, MachineRunner } from './machineRunner.js';

export interface MachineSettings {
	peer: string;
	/** The project on the peer, by name or id. */
	project: string;
	wake: 'auto' | 'never';
	shell?: MachineShell | undefined;
	timeoutSeconds: number;
	/** How long a check the user runs waits for the admin of the peer to approve a request that is not allowed yet. */
	approvalWaitSeconds: number;
}

/** What `machine run` keeps of the output: a bigger answer is cut. */
const OUTPUT_LIMIT = '1 MiB';

interface AnswerEnvelope {
	status: number;
	headers: Record<string, string>;
	body: unknown;
}

function isMapping(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The envelope the peer printed, or undefined when it is not one. */
function parseAnswer(stdout: string): AnswerEnvelope | undefined {
	let parsed: unknown;
	try {
		parsed = JSON.parse(stdout) as unknown;
	} catch {
		return undefined;
	}
	if (!isMapping(parsed)) return undefined;
	const { status, headers, body } = parsed;
	if (typeof status !== 'number' || !Number.isInteger(status) || status < 200 || status > 599) return undefined;
	if (!isMapping(headers)) return undefined;
	const texts: Record<string, string> = {};
	for (const [name, value] of Object.entries(headers)) {
		if (typeof value !== 'string') return undefined;
		texts[name] = value;
	}
	return { status, headers: texts, body };
}

const NO_BODY_STATUS = new Set([204, 205, 304]);

export function createMachineTransport(
	settings: MachineSettings,
	runner: MachineRunner,
	/** Present only for `task strategy check`: the request may be HELD for the admin of the peer instead of refused at once. */
	access?: AccessRequestContext
): TransportInstance {
	const baseUrl = `machine://${settings.peer}/${settings.project}`;
	const timeoutMs = settings.timeoutSeconds * 1000;
	const command = serveCommand(settings.project);
	const allowEntry = allowEntryText(settings.peer, settings.project, settings.shell);
	const approval =
		access === undefined
			? undefined
			: { waitSeconds: settings.approvalWaitSeconds, why: approvalWhy(settings.project) };
	let closed = false;
	let announced = false;
	const accessContext: AccessContext = {
		peer: settings.peer,
		allowEntry,
		wake: settings.wake,
		approvalWaitSeconds: settings.approvalWaitSeconds,
	};

	// Said once, BEFORE the wait: what the user is waiting for, where it is approved and what the request declares.
	const announceAccessRequest = (): void => {
		if (access === undefined || approval === undefined || announced) return;
		announced = true;
		access.progress(
			`strategy check: if ${settings.peer} does not allow \`${command}\` yet, this check waits up to ${settings.approvalWaitSeconds} s for its admin to approve the request (\`machine requests\` on ${settings.peer}, or the Requests page there). The request declares: input JSON, at most 64k, any UTF-8 text (--stdin-format json --stdin-chars utf8-text --stdin-max 64k); reason shown: "${approval.why}".`
		);
	};

	// The entry the admin signs once; every refusal below names it, so the fix is one command to copy.
	const refused = (text: string, cause: string, fix: string): RemoteUnauthorizedError =>
		new RemoteUnauthorizedError(
			'forbidden',
			`${settings.peer} refused to run the command for this project (${firstLine(text) || cause})`,
			`${cause}. ${fix} (then retry; \`machine allowed ${settings.peer}\` shows what is allowed)`
		);

	const unreachable = (text: string): MachineUnreachableError => {
		const reason = firstLine(text) || 'no answer';
		const asleep =
			settings.wake === 'never'
				? `${settings.peer} did not answer and this project has wake: never, so nothing tried to wake it: it may be asleep. Wake it (machine wake ${settings.peer}) and retry, or remove wake: never to let machine run wake it`
				: `${settings.peer} did not answer. machine run wakes a peer that has a Wake-on-LAN setting before giving up; if this one has none, set it once (machine peer connect ${settings.peer} --address <ip>:<port> --wake-mac <mac>, see machine wake-info ${settings.peer}), or check that the machine is on and its daemon runs (machine status there)`;
		return new MachineUnreachableError(settings.peer, reason, `${asleep}. Then run: task strategy check`);
	};

	// A machine this computer does not know is a configuration mistake, not a network one: pinging it would mislead.
	const unknownMachine = (text: string): MachineUnreachableError =>
		new MachineUnreachableError(
			settings.peer,
			firstLine(text) || `unknown machine ${settings.peer}`,
			`The peer "${settings.peer}" (transport.options.peer) is not a machine known here: use a name, alias or id from \`machine list\` (the line above names the known machines), then: task strategy check`
		);

	const otherFailure = (text: string, code: string | undefined): MachineUnreachableError =>
		new MachineUnreachableError(
			settings.peer,
			firstLine(text) || 'machine run failed without a message',
			`machine run failed before the command ran${code === undefined ? '' : ` (code ${code}): the message above is machine's own cause and fix`}. If it does not help, run \`machine ping ${settings.peer}\` (it needs no allow-list entry) and \`machine status\`, then: task strategy check`
		);

	// An older machine (no JSON document for a refusal): only its words tell what happened.
	const failedByText = (text: string): Error => {
		switch (classifyMachineFailure(text)) {
			case 'refused':
				return refused(
					text,
					`The allow list of ${settings.peer} does not contain this command with its input`,
					`On the machine that holds the admin key run: ${allowEntry}`
				);
			case 'unreachable':
				return unreachable(text);
			default:
				return /unknown machine/i.test(text) ? unknownMachine(text) : otherFailure(text, undefined);
		}
	};

	// The code of the `machine run --json` document (machine-owner, decision 114) is the classifier; the text only quotes.
	const failedMachineError = (outcome: Extract<MachineOutcome, { kind: 'failed' }>, kind: 'read' | 'write'): Error => {
		const text = outcome.stderr;
		// A machine CLI that predates the input declaration (--stdin-format) sent the request without the rule: nothing could be held for approval.
		// A machine CLI without the input declaration never held the request: the wait did not happen.
		const held = approval !== undefined && outcome.inputDeclaration !== 'unsupported';
		const legacy =
			outcome.inputDeclaration === 'unsupported'
				? ' This machine CLI predates the input declaration of machine run (machine 2026.11.29-248): update it here (machine cli update) so that a first request carries its rule and can be held for approval; until then the entry must exist before.'
				: '';
		switch (outcome.code) {
			case undefined:
				return failedByText(text);
			case 'refused:not-allowed':
				return refused(
					text,
					!held
						? `The allow list of ${settings.peer} does not contain this command`
						: `The allow list of ${settings.peer} does not contain this command and nobody approved the held request within ${settings.approvalWaitSeconds} s (the request has ended)`,
					!held
						? `On the machine that holds the admin key run: ${allowEntry} (the template covers every project of the peer)${legacy}`
						: `Run task strategy check again and approve the request on ${settings.peer} while it waits (\`machine requests\` there; a longer wait: transport.options.approvalWaitSeconds, up to 3600), or on the machine that holds the admin key run: ${allowEntry} (the template covers every project of the peer)${legacy}`
				);
			case 'refused:input-not-allowed':
				return refused(
					text,
					`The entry for this command on ${settings.peer} declares no input, and the request travels on stdin`,
					`On the machine that holds the admin key withdraw that entry (machine admin allow ${settings.peer} --list shows the numbered entries, then machine admin allow ${settings.peer} --remove --index <n>) and allow it again with its input: ${allowEntry}${legacy}`
				);
			case 'refused:input-too-large':
				return refused(
					text,
					`The request is larger than the \`--stdin-max\` of the entry on ${settings.peer} (this transport sends at most 64 KiB)`,
					`If the entry declares less than 64k, replace it with: ${allowEntry}; otherwise send less at once (a shorter comment or description)`
				);
			case 'refused:input-chars':
				return refused(
					text,
					`The request holds a character the entry on ${settings.peer} does not allow (a control character, a bidi control, or a family missing in --stdin-chars)`,
					`The entry must declare \`--stdin-chars utf8-text\` (any text): ${allowEntry}. Control characters other than the line feed, and bidi controls, are always refused: remove them from the text`
				);
			case 'refused:input-format':
				return refused(
					text,
					`machine on ${settings.peer} found the request malformed (not UTF-8, not strict JSON, too deep, a duplicate or forbidden key, or the size or hash does not match)`,
					'This is a bug of the caller: report it with task cli logs (the content of the request is never logged)'
				);
			case 'refused:input-declaration-missing':
				// This transport sends the declaration with every call when the machine CLI has it: seeing this code means a mismatch, never an entry to create.
				return refused(
					text,
					`machine on ${settings.peer} says the command is not allowed yet and the request carried no input declaration, although this transport declares it (--stdin-format json --stdin-chars utf8-text --stdin-max 64k) whenever the local machine CLI supports it`,
					'This is a mismatch between the machine and task versions: update both (machine cli update, task cli update), then run: task strategy check. If it persists, report it with task cli logs'
				);
			case 'refused:other':
				return refused(
					text,
					`${settings.peer} refused the request for a reason other than the allow list (busy, rate limited, hold limits, or a revoked machine)`,
					`Read the reason quoted above and \`machine requests\` on ${settings.peer}; a busy or rate limited peer can be retried a moment later`
				);
			case 'refused:deny-listed':
				// Never held, never fixed by an approval: the owner of the peer blocked this command. No allow entry is offered (an
				// `admin allow` cannot lift a block) and the target's own text, which names the entry and its reason, is shown whole.
				return new RemoteUnauthorizedError(
					'forbidden',
					`${settings.peer} refused to run the command for this project: ${text.trim() || 'refused:deny-listed'}`,
					'The owner of that machine blocked this command in its allow list (`machine allowed` there lists the Blocked entries); only the owner can remove the block'
				);
			case 'denied':
				return refused(
					text,
					`The owner of ${settings.peer} denied the request`,
					`Ask the owner, or have the command allowed on the machine that holds the admin key: ${allowEntry}`
				);
			case 'target-too-old':
				return new MachineUnreachableError(
					settings.peer,
					firstLine(text) || 'target-too-old',
					`${settings.peer} refused the request as malformed and nothing ran: either its machine is older than the stdin channel (run \`machine cli update\` there, version 2026.11.28-239 or later), or the request is damaged (then report it with task cli logs). Then: task strategy check`
				);
			case 'unreachable':
				return unreachable(text);
			case 'unknown-machine':
				return unknownMachine(text);
			case 'timeout':
				return new RemoteTimeoutError(settings.peer, timeoutMs, kind);
			default:
				// usage, failed, or a code of a newer machine: quoted, never a crash.
				return otherFailure(text, outcome.code);
		}
	};

	// The same classification as failedMachineError, as the state/cause/actor/fix of `task strategy check` (an agent acts on it).
	const adviceOfFailure = (outcome: Extract<MachineOutcome, { kind: 'failed' }>): AccessAdvice => {
		const ctx = accessContext;
		const peer = settings.peer;
		const said = firstLine(outcome.stderr);
		const quoted = said === '' ? '' : `: ${said}`;
		const held = approval !== undefined && outcome.inputDeclaration !== 'unsupported';
		const noEntry = `${peer} allows no entry for \`task serve\` with this input yet: nothing was ever approved there, or the entry was removed`;
		const failedBeforeRun = (code: string): AccessAdvice =>
			unknownFailure('the user of this computer', `machine run failed before the command ran${code}${said === '' ? ': no message' : quoted}`, [
				`machine ping ${peer}   # needs no allow entry`,
				'machine status',
				RERUN_CHECK,
			]);
		switch (outcome.code) {
			case undefined:
				switch (classifyMachineFailure(outcome.stderr)) {
					case 'refused':
						return needsEntry(ctx, noEntry);
					case 'unreachable':
						return unreachableAdvice(ctx, said || `${peer} did not answer`);
					default:
						return /unknown machine/i.test(outcome.stderr)
							? unknownPeer(ctx, `${peer} is not a machine known on this computer`)
							: failedBeforeRun('');
				}
			case 'refused:not-allowed':
				if (held) return waitingApproval(ctx);
				return needsEntry(
					ctx,
					outcome.inputDeclaration === 'unsupported'
						? `${noEntry} (this machine CLI is too old to hold a first request for approval: machine cli update)`
						: noEntry
				);
			case 'refused:input-not-allowed':
				return needsEntry(ctx, `the entry for \`task serve\` on ${peer} declares no input, and the request travels on stdin`, [
					`machine admin allow ${peer} --list   # the numbered entries`,
					`machine admin allow ${peer} --remove --index <n>   # the entry that has no input`,
					allowEntry,
					RERUN_CHECK,
				]);
			case 'refused:input-too-large':
				return needsEntry(ctx, `the entry on ${peer} allows less input than the 64k this transport sends`);
			case 'refused:input-chars':
				return needsEntry(
					ctx,
					`the entry on ${peer} does not allow every character of the request (it must declare --stdin-chars utf8-text)`
				);
			case 'refused:input-format':
				return unknownFailure('the maintainer of task (a bug of the caller)', `machine on ${peer} found the request malformed`, [
					'task cli logs',
				]);
			case 'refused:input-declaration-missing':
				return unsupportedVersion(
					'machine says the command is not allowed yet and the request carried no input declaration: the machine and task versions do not match',
					'the user of this computer',
					['machine cli update', 'task cli update', RERUN_CHECK]
				);
			case 'refused:other':
				return unknownFailure(
					`the owner of ${peer}`,
					`${peer} refused for a reason other than the allow list (busy, rate limited, hold limits, or a revoked machine)${quoted}`,
					[`machine requests   # on ${peer}`, RERUN_CHECK]
				);
			case 'refused:deny-listed':
				return refusedByOwner(ctx, `${peer} blocked \`task serve\` in its allow list${quoted}`, [
					`machine allowed   # on ${peer}: lists the Blocked entries; only its owner can remove one`,
				]);
			case 'denied':
				return refusedByOwner(ctx, `the owner of ${peer} denied the request`, [
					`${allowEntry}   # only if the owner agrees, on the machine that holds the admin key`,
					RERUN_CHECK,
				]);
			case 'target-too-old':
				return unsupportedVersion(
					`${peer} refused the request as malformed and nothing ran: its machine is older than the stdin channel, or the request is damaged`,
					`the owner of ${peer}, on ${peer}`,
					[`machine cli update   # on ${peer}: version 2026.11.28-239 or later`, RERUN_CHECK]
				);
			case 'unreachable':
				return unreachableAdvice(ctx, said || `${peer} did not answer`);
			case 'unknown-machine':
				return unknownPeer(ctx, `${peer} is not a machine known on this computer`);
			case 'timeout':
				return unreachableAdvice(ctx, `no answer from ${peer} within ${settings.timeoutSeconds} s`);
			default:
				return failedBeforeRun(` (code ${outcome.code})`);
		}
	};

	const failedMachine = (outcome: Extract<MachineOutcome, { kind: 'failed' }>, kind: 'read' | 'write'): Error =>
		withAccess(failedMachineError(outcome, kind), adviceOfFailure(outcome));

	const answerOf = (outcome: MachineOutcome, method: string): AnswerEnvelope => {
		const kind = method === 'GET' ? 'read' : 'write';
		if (outcome.kind === 'failed') throw failedMachine(outcome, kind);
		if (outcome.kind === 'timeout' || outcome.timedOut) {
			throw withAccess(
				new RemoteTimeoutError(settings.peer, timeoutMs, kind),
				unreachableAdvice(accessContext, `no answer from ${settings.peer} within ${settings.timeoutSeconds} s`)
			);
		}
		if (outcome.truncated) {
			throw new BackendRejectedError(
				'remote',
				'machine run',
				`the answer of ${settings.peer} is larger than the ${OUTPUT_LIMIT} that machine run keeps and was cut`,
				kind === 'read'
					? 'Ask for less at once (a smaller page: task list --limit), then retry'
					: `The change may have been applied: check with task show (or task list) before repeating it. Nothing can be read back from an answer that was cut`
			);
		}
		if (outcome.exitCode !== 0) {
			throw withAccess(
				new MachineUnreachableError(
				settings.peer,
				`task serve --stdio exited ${outcome.exitCode === null ? 'killed' : outcome.exitCode} on ${settings.peer}: ${firstLine(outcome.stderr) || 'no message'}`,
				`On ${settings.peer} check that task is installed and recent (task -v), that the project ${settings.project} exists there (project list), and run task strategy check here. ${kind === 'write' ? 'The change may have been applied: check with task show before repeating it.' : 'The read can be repeated.'}`
			),
				unknownFailure(
					`the admin of ${settings.peer}, on ${settings.peer}`,
					`task serve --stdio exited ${outcome.exitCode === null ? 'killed' : outcome.exitCode} on ${settings.peer}: ${firstLine(outcome.stderr) || 'no message'}`,
					[
						`task -v   # on ${settings.peer}: task must be installed and recent`,
						`project list   # on ${settings.peer}: the project ${settings.project} must exist`,
						RERUN_CHECK,
					]
				)
			);
		}
		const answer = parseAnswer(outcome.stdout);
		if (answer === undefined) {
			throw new RemoteIncompatibleError(baseUrl, PROTOCOL_VERSION, undefined);
		}
		return answer;
	};

	return {
		baseUrl,
		// the peer's allow list decides, there is no bearer token to check
		tokenless: true,
		headers: () => ({ [PROTOCOL_HEADER]: String(PROTOCOL_MIN) }),

		async fetch(path, init = {}) {
			if (closed) throw new Error(`the connection to ${settings.peer} was closed; open the project again`);
			const method = init.method ?? 'GET';
			let body: unknown;
			if (init.body !== undefined) {
				try {
					body = JSON.parse(init.body) as unknown;
				} catch {
					throw new BackendRejectedError(
						'remote',
						'machine run',
						'the request body is not JSON, and the stdio protocol carries JSON only',
						'This is a bug of the caller: report it with task cli logs'
					);
				}
			}
			const envelope = {
				method,
				path,
				headers: { [PROTOCOL_HEADER]: String(PROTOCOL_MIN), ...init.headers },
				...(body === undefined ? {} : { body }),
			};
			const stdin = JSON.stringify(envelope);
			// The size is of the UTF-8 bytes (an accent is two), the unit of `--stdin-max`. Nothing is run for a request over the cap.
			const bytes = Buffer.byteLength(stdin, 'utf8');
			if (bytes > MACHINE_INPUT_MAX_BYTES) {
				throw new BackendRejectedError(
					'remote',
					'machine run',
					`the request is ${bytes} bytes and machine run carries at most ${MACHINE_INPUT_MAX_BYTES} bytes (64 KiB) of input to ${settings.peer}`,
					'Send less at once: a shorter text (a comment or a description is cut into several, or kept shorter). A larger limit needs `--stdin-max` raised in the allow entry of the peer and the limit of this transport raised, once machine supports more than 64k'
				);
			}
			announceAccessRequest();
			const outcome = await runner.run({
				peer: settings.peer,
				shell: settings.shell,
				wake: settings.wake,
				command,
				stdin,
				// The wait of the owner is time of the call, not of the command: it must not eat the time limit of the request.
				timeoutMs: approval === undefined ? timeoutMs : timeoutMs + approval.waitSeconds * 1000,
				...(approval === undefined ? {} : { approval }),
			});
			const answer = answerOf(outcome, method);
			const noBody = NO_BODY_STATUS.has(answer.status) || answer.body === undefined;
			return new Response(noBody ? null : JSON.stringify(answer.body), {
				status: answer.status,
				headers: answer.headers,
			});
		},

		describe: () => [
			`peer: ${settings.peer}${settings.shell === undefined ? '' : ` (shell ${settings.shell})`}`,
			`project on the peer: ${settings.project}`,
			`command: ${command} (one process per request, the request on stdin, run by machine run)`,
			`wake: ${settings.wake === 'never' ? 'never (--no-wake: a sleeping peer is not woken)' : 'auto (machine run wakes a peer with a Wake-on-LAN setting; nothing pings or polls)'}`,
			`timeout: ${settings.timeoutSeconds} s per request`,
			`access request: only \`task strategy check\` holds a request the peer does not allow yet, up to ${settings.approvalWaitSeconds} s (approvalWaitSeconds); every other command fails at once with the entry to create`,
			`allow entry needed on the admin machine (one typed entry covers every project of the peer): ${allowEntry}`,
		],

		dispose() {
			closed = true;
			return Promise.resolve();
		},
	};
}
