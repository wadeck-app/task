// Why a request to a peer works or not, as an AccessAdvice (plugins/kinds.ts): one state, the cause, who acts and where, the exact commands.
// Pure text builders; machineTransport.ts and nodeMachineRunner.ts attach the result to the error they throw, `task strategy check`
// summarises it. The last command of every fix is the re-run of the check, so an agent knows what to do after.
import type { AccessAdvice } from '../kinds.js';

/** What the sentences need to name: the peer and the one-line admin command of its allow entry (the same one the refusal hints print). */
export interface AccessContext {
	peer: string;
	allowEntry: string;
	wake: 'auto' | 'never';
	approvalWaitSeconds: number;
}

export const RERUN_CHECK = 'task strategy check';

const ADMIN = (peer: string): string => `the admin of ${peer}, on the machine that holds its admin key`;
const USER_HERE = 'the user of this computer';

/** Attaches the advice to the error (read back by `accessOf` of the remote check). Returns the same error. */
export function withAccess<E extends Error>(error: E, access: AccessAdvice): E {
	return Object.assign(error, { access });
}

export const ready = (ctx: AccessContext): AccessAdvice => ({
	state: 'ready',
	cause: `${ctx.peer} answered: it allows \`task serve\` with this input and the request ran there`,
	actor: 'nobody',
	fix: [],
});

/** No entry (or none that fits): the request was refused at once, nothing is waiting. */
export const needsEntry = (ctx: AccessContext, cause: string, fix?: string[]): AccessAdvice => ({
	state: 'needs-allow-entry',
	cause,
	actor: ADMIN(ctx.peer),
	fix: fix ?? [ctx.allowEntry, RERUN_CHECK],
});

/** The request was held for the owner of the peer and nobody approved it before the wait ended: the request is over. */
export const waitingApproval = (ctx: AccessContext): AccessAdvice => ({
	state: 'waiting-owner-approval',
	cause: `${ctx.peer} does not allow \`task serve\` yet; the check held a request there for ${ctx.approvalWaitSeconds} s and nobody approved it (the request has ended)`,
	actor: `the owner of ${ctx.peer}, on ${ctx.peer} (the Requests page of its machine app-module, or machine requests)`,
	fix: [
		`${RERUN_CHECK}   # then approve the held request on ${ctx.peer} while it waits`,
		`${ctx.allowEntry}   # alternative: sign the entry once, on the machine that holds the admin key`,
	],
});

export const unreachable = (ctx: AccessContext, cause: string): AccessAdvice => ({
	state: 'peer-unreachable',
	cause,
	actor:
		ctx.wake === 'never'
			? `${USER_HERE} (wake: never is set: nothing woke the peer) or the owner of ${ctx.peer} (power, machine daemon)`
			: `the owner of ${ctx.peer} (power, machine daemon, Wake-on-LAN setting) or ${USER_HERE}`,
	fix:
		ctx.wake === 'never'
			? [`machine wake ${ctx.peer}`, RERUN_CHECK]
			: [`machine ping ${ctx.peer}   # needs no allow entry`, `machine wake-info ${ctx.peer}`, RERUN_CHECK],
});

export const unknownPeer = (ctx: AccessContext, cause: string): AccessAdvice => ({
	state: 'peer-unreachable',
	cause,
	actor: USER_HERE,
	fix: ['machine list   # the names, aliases and ids known on this computer', RERUN_CHECK],
});

export const unsupportedVersion = (cause: string, actor: string, fix: string[]): AccessAdvice => ({
	state: 'unsupported-machine-version',
	cause,
	actor,
	fix,
});

export const refusedByOwner = (ctx: AccessContext, cause: string, fix: string[]): AccessAdvice => ({
	state: 'refused-by-owner',
	cause,
	actor: `the owner of ${ctx.peer}, on ${ctx.peer} (an allow entry cannot lift a refusal)`,
	fix,
});

export const unknownFailure = (actor: string, cause: string, fix: string[]): AccessAdvice => ({
	state: 'unknown',
	cause,
	actor,
	fix,
});
