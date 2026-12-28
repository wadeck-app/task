// The contract of the `transport` point, declared by the plugin `remote`: how this node talks to ONE other node. This is the one
// file of `remote` other plugins may import (architecture PLUGIN_CONTRACT_FILES). No open channel, no delay set by task, no retry.
import type { Plugin, PluginInstance } from '../../plugin-host/index.js';

/** How a call that ends ended. */
export type TransportAnswer =
	| { outcome: 'applied'; result: unknown }
	/** The peer's domain error, to be handed on unchanged. */
	| { outcome: 'refused'; error: unknown }
	/** The peer ran the operation and could not classify what went wrong. */
	| { outcome: 'failed'; message: string }
	/** Never sent: nothing happened on the peer. */
	| { outcome: 'unreachable'; reason: string };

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

/** Nothing is handed to a transport at creation yet. */
export type TransportContext = Record<string, never>;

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

	constructor({ peer, operation, sentAt }: SentCall, cause?: unknown) {
		super(
			`outcome unknown: the connection to "${peer}" was lost after "${operation}" was sent (${sentAt}); it may have been applied. Re-read on the peer before sending it again`,
			cause === undefined ? undefined : { cause }
		);
		this.name = 'OutcomeUnknownError';
		this.peer = peer;
		this.operation = operation;
		this.sentAt = sentAt;
	}
}
