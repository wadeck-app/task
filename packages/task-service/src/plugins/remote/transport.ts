// The contract of the `transport` point, declared by the plugin `remote`: how this node talks to ONE other node. This is the one
// file of `remote` other plugins may import (architecture PLUGIN_CONTRACT_FILES): the point, its errors, the envelope `remote` puts
// around a catalogue operation and what the peer side does with it, so every transport receives alike. No open channel, no delay set
// by task, no retry.
import {
	AmbiguousTaskPrefixError,
	BackendAuthError,
	BackendDataError,
	BackendLimitError,
	BackendRejectedError,
	BackendTimeoutError,
	BackendUnreachableError,
	CommentNotFoundError,
	InvalidCommentTextError,
	InvalidOperationStampError,
	InvalidTaskFieldError,
	OPERATION_CATALOGUE,
	OperationInputError,
	PartialWriteError,
	RateLimitedError,
	TaskConflictError,
	TaskNotFoundError,
	UnsupportedByBackendError,
	WriteLockTimeoutError,
	checkOperationInput,
	runOperation,
} from '@wadeck-app/task-core';
import type { OperationName, OperationStamp, ProjectSettings, TaskBackend } from '@wadeck-app/task-core';

import { PluginCreateError } from '../../plugin-host/index.js';
import type { Plugin, PluginInstance } from '../../plugin-host/index.js';
import type { ReadNotice } from '../kinds.js';

/** Most transport calls one operation may go through; the next one is refused. Stops loops, it is no security measure. */
export const HOP_LIMIT = 5;

/**
 * A `command` is an operation someone asks for; an `application` is one already decided that is being applied. An application is
 * never submitted again, also through a distributed peer (plan, "Two paths").
 */
export type Delivery = 'command' | 'application';

/** What travels to the peer: the operation's input and the delivery facts the catalogue does not hold. */
export interface RemoteEnvelope {
	delivery: Delivery;
	/** Schema number of the operation on the calling side. */
	schema: number;
	/** The projects the operation went through, the caller's own last: its length is the number of hops. */
	route: string[];
	input: Record<string, unknown>;
	stamp?: OperationStamp;
	freshReads?: true;
	memoryCache?: true;
}

/** How a call that ends ended. */
export type TransportAnswer = (
	| { outcome: 'applied'; result: unknown }
	/** The peer's domain error, to be handed on unchanged. */
	| { outcome: 'refused'; error: unknown }
	/** The peer ran the operation and could not classify what went wrong. */
	| { outcome: 'failed'; message: string }
	/** Never sent: nothing happened on the peer. */
	| { outcome: 'unreachable'; reason: string }
) & {
	/** What the peer's storage wants the user to know about its reads. */
	notices?: ReadNotice[];
};

export interface TransportCallOptions {
	/** The caller's only way to stop waiting. Aborted before sending: `unreachable`; after: {@link OutcomeUnknownError}. */
	signal?: AbortSignal;
}

export interface TransportInstance extends PluginInstance {
	/**
	 * Runs `operation` with `body` on `peer` (the project reference there). Settles with an answer, throws
	 * {@link OutcomeUnknownError} when the connection is lost after sending, or never settles (the caller cancels).
	 */
	call(peer: string, operation: string, body: unknown, options?: TransportCallOptions): Promise<TransportAnswer>;
}

/** A project opened on the receiving side. */
export interface PeerHandle {
	/** Its storage, as a command of that project uses it. */
	backend: TaskBackend;
	/** The storage instance's backend itself, opened: what it can really do. */
	opened: () => Promise<TaskBackend>;
	/** Statuses, types and priorities of the peer's own config. */
	settings: () => ProjectSettings;
	takeNotices: () => ReadNotice[];
	dispose: () => Promise<void>;
}

export interface PeerOpenOptions {
	/** The route of the envelope: what the peer's own `remote` storage continues from. */
	route: readonly string[];
	/** The marker of the envelope: what the peer's storage does with a write may depend on it. */
	delivery: Delivery;
	freshReads?: boolean;
	memoryCache?: boolean;
}

/** What the host hands a transport at creation. */
export interface TransportContext {
	/** Opens a project of THIS machine by its registry reference (the `local` transport; a peer entry point). */
	openPeer: (peer: string, options: PeerOpenOptions) => Promise<PeerHandle>;
	now: () => Date;
}

export type TransportPlugin = Plugin<'transport', TransportInstance, TransportContext>;

export interface SentCall {
	peer: string;
	operation: string;
	/** ISO instant, given by the transport. */
	sentAt: string;
}

/** The connection was lost after sending: the operation may have been applied, so it is never a success nor a failure. */
export class OutcomeUnknownError extends Error {
	readonly peer: string;
	readonly operation: string;
	readonly sentAt: string;
	readonly hint: string;

	constructor({ peer, operation, sentAt }: SentCall, cause?: unknown) {
		super(
			`outcome unknown: the connection to "${peer}" was lost after "${operation}" was sent (${sentAt}); it may have been applied. Re-read on the peer before sending it again`,
			cause === undefined ? undefined : { cause }
		);
		this.name = 'OutcomeUnknownError';
		this.peer = peer;
		this.operation = operation;
		this.sentAt = sentAt;
		this.hint = `Look first: task list --fresh -p ${peer} (or task show <id> -p ${peer}); a create can be repeated safely with its --idempotency-key.`;
	}
}

/** The operation never left: nothing happened on the peer. */
export class PeerUnreachableError extends Error {
	readonly hint: string;

	constructor(
		readonly peer: string,
		readonly operation: string,
		readonly reason: string
	) {
		super(`the peer "${peer}" cannot be reached, nothing was sent ("${operation}"): ${reason}`);
		this.name = 'PeerUnreachableError';
		this.hint = `Check storage.options.peer in the project's config.yml ("project list" shows the registered ones) and the peer itself: task storage check -p ${peer}`;
	}
}

/** The peer ran the operation and failed in a way it could not classify. */
export class RemoteFailedError extends Error {
	readonly hint: string;

	constructor(
		readonly peer: string,
		readonly operation: string,
		readonly peerMessage: string
	) {
		super(`"${operation}" failed on the peer "${peer}": ${peerMessage}`);
		this.name = 'RemoteFailedError';
		const more = `"task cli logs" and task storage check -p ${peer} show more.`;
		const reads =
			Object.hasOwn(OPERATION_CATALOGUE, operation) &&
			OPERATION_CATALOGUE[operation as OperationName].effect === 'read';
		this.hint = reads
			? `Nothing was written (it only reads): ${more}`
			: `Part of it may have been written: re-read on the peer before sending it again; ${more}`;
	}
}

export class RemoteHopLimitError extends Error {
	readonly hint =
		'A `remote` storage points back into its own chain, or the chain is too long: set storage.options.peer of one of these projects to the project that holds the tasks.';

	constructor(readonly chain: readonly string[]) {
		super(`remote chain of more than ${HOP_LIMIT} hops, refused: ${chain.join(' -> ')}`);
		this.name = 'RemoteHopLimitError';
	}
}

/** The two sides do not speak the same number of an operation. */
export class RemoteSchemaError extends Error {
	readonly hint = 'Run "task cli update" on the older node.';

	constructor(peer: string, operation: string, sent: number, known: number | undefined) {
		super(
			`"${operation}": the caller uses schema ${sent} and the peer "${peer}" ${known === undefined ? 'does not know the operation' : `schema ${known}`}; update the older node`
		);
		this.name = 'RemoteSchemaError';
	}
}

/** The peer received something that is not an envelope: nothing was opened or run. */
export class RemoteEnvelopeError extends Error {
	readonly hint = 'The two sides do not speak alike: run "task cli update" on both nodes.';

	constructor(peer: string, operation: string, problem: string) {
		super(`"${operation}" refused by the peer "${peer}", nothing was done: malformed envelope, ${problem}`);
		this.name = 'RemoteEnvelopeError';
	}
}

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** Why `body` is not a {@link RemoteEnvelope}, or undefined. The input itself is checked against the catalogue afterwards. */
function envelopeProblem(body: unknown): string | undefined {
	if (!isObject(body)) return 'the body is not an object';
	const { schema, route, input, delivery, stamp } = body;
	if (!Number.isInteger(schema)) return 'schema must be a whole number';
	if (!Array.isArray(route) || route.length === 0 || !route.every(name => typeof name === 'string')) {
		return 'route must be a non-empty list of project names';
	}
	if (!isObject(input)) return 'input must be an object';
	if (delivery !== 'command' && delivery !== 'application') return 'delivery must be command or application';
	return stamp === undefined || isObject(stamp) ? undefined : 'stamp must be an object';
}

/** Errors that carry their meaning to the caller: handed back unchanged. Anything else is an unclassified failure. */
const DOMAIN_ERRORS = [
	AmbiguousTaskPrefixError,
	BackendAuthError,
	BackendDataError,
	BackendLimitError,
	BackendRejectedError,
	BackendTimeoutError,
	BackendUnreachableError,
	CommentNotFoundError,
	InvalidCommentTextError,
	InvalidOperationStampError,
	InvalidTaskFieldError,
	OperationInputError,
	PartialWriteError,
	RateLimitedError,
	TaskConflictError,
	TaskNotFoundError,
	UnsupportedByBackendError,
	WriteLockTimeoutError,
	// The peer's storage could not be opened (a token, a server): the adapters explain its cause.
	PluginCreateError,
	// The same chain one hop further.
	OutcomeUnknownError,
	PeerUnreachableError,
	RemoteFailedError,
	RemoteHopLimitError,
	RemoteSchemaError,
	RemoteEnvelopeError,
];

const textOf = (error: unknown): string => {
	if (!(error instanceof Error)) return String(error);
	const { hint } = error as Error & { hint?: unknown };
	return typeof hint === 'string' ? `${error.message} (${hint})` : error.message;
};

/**
 * The receiving side of a call: checks the envelope (schema number, hop limit, closed input), opens the peer and runs the operation.
 * Nothing is opened for a refused envelope. Never throws.
 */
export async function receiveCall(
	peer: string,
	operation: string,
	body: unknown,
	openPeer: (options: PeerOpenOptions) => Promise<PeerHandle>
): Promise<TransportAnswer> {
	const malformed = envelopeProblem(body);
	if (malformed !== undefined) {
		return { outcome: 'refused', error: new RemoteEnvelopeError(peer, operation, malformed) };
	}
	const { schema, route, input, delivery, stamp, freshReads, memoryCache } = body as RemoteEnvelope;
	const known = Object.hasOwn(OPERATION_CATALOGUE, operation)
		? OPERATION_CATALOGUE[operation as OperationName].schema
		: undefined;
	if (known === undefined || schema !== known) {
		return { outcome: 'refused', error: new RemoteSchemaError(peer, operation, schema, known) };
	}
	if (route.length > HOP_LIMIT) return { outcome: 'refused', error: new RemoteHopLimitError([...route, peer]) };
	const name = operation as OperationName;
	try {
		checkOperationInput(name, input);
	} catch (error) {
		return { outcome: 'refused', error };
	}
	let handle: PeerHandle;
	try {
		handle = await openPeer({
			route,
			delivery,
			...(freshReads === true ? { freshReads } : {}),
			...(memoryCache === true ? { memoryCache } : {}),
		});
	} catch (error) {
		return { outcome: 'unreachable', reason: textOf(error) };
	}
	let answer: TransportAnswer;
	try {
		// What the storage can do is only known once it is opened (it may be a `remote` itself).
		const needsInstance = name === 'capabilities' || name === 'syncLabels';
		const backend = needsInstance ? await handle.opened() : handle.backend;
		const result =
			name === 'projectSettings'
				? handle.settings()
				: await runOperation(backend, name, input, stamp === undefined ? {} : { stamp });
		answer = { outcome: 'applied', result };
	} catch (error) {
		answer = DOMAIN_ERRORS.some(type => error instanceof type)
			? { outcome: 'refused', error }
			: { outcome: 'failed', message: textOf(error) };
	}
	const notices = handle.takeNotices();
	return notices.length === 0 ? answer : { ...answer, notices };
}
