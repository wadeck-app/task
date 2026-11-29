// The hop counter of the remote protocol: how many task servers a request has already crossed. A project on the `remote` strategy may
// point at a server whose own project is `remote` again (a wrapper over a wrapper), so a loop (A -> B -> A) or a long chain is possible.
// Each hop adds one to the header `X-Task-Hops`; a server refuses a request over its limit and a client refuses to send one.
//
// The count of the request BEING SERVED by this process travels in an AsyncLocalStorage: the nested RemoteBackend call is made deep
// inside the operation (`runOperation`), and passing the number down would change the signature of every operation and of the port.
// Kept apart from protocol.ts, which imports no Node module.
import { AsyncLocalStorage } from 'node:async_hooks';

/** Optional request header, a whole number: the hops the request has made, this one included. Absent = 0 (a direct client). */
export const HOPS_HEADER = 'X-Task-Hops';
/** The limit of a server and of a remote strategy when none is configured. */
export const DEFAULT_MAX_HOPS = 5;

const served = new AsyncLocalStorage<{ hops: number }>();

/** Runs `fn` as the serving of a request that arrived with `hops`: every remote call made inside it continues that chain. */
export function runAtHops<T>(hops: number, fn: () => T): T {
	return served.run({ hops }, fn);
}

/** The hops of the request this process is serving right now, 0 when it is not serving one. */
export function currentHops(): number {
	return served.getStore()?.hops ?? 0;
}

/** The value a client sends: one more than the request being served, 1 for a direct call. */
export function nextHops(): number {
	return currentHops() + 1;
}

/** A configured limit: a whole number of at least 1, or a text saying what is wrong. */
export function checkMaxHops(value: unknown): number | string {
	if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
		return `must be a whole number of at least 1 (default ${DEFAULT_MAX_HOPS}), found ${JSON.stringify(value) ?? String(value)}`;
	}
	return value;
}

/** Why a request over the limit is refused: the limit, the chain and the fix, in one text (the caller adds nothing). */
export function hopLimitMessage(hops: number, limit: number, where: string): string {
	return `this request crossed ${hops} task servers; ${where} allows ${limit} (header ${HOPS_HEADER})`;
}

export const HOP_LIMIT_HINT =
	'Nothing was changed. A chain of remote projects that comes back to itself (A to B to A) never ends: break the loop in the strategy of one of the projects. For a long legitimate chain, raise the limit: `maxHops` in strategy.options of the remote project, or `task serve --max-hops <n>` on the server.';
