// The port between the task domain and the network that carries a task to another machine. The domain (taskMessage.ts, the use cases)
// knows only this interface; a transport (machine send/inbox, ssh, later `machine distribute`) is a thin adapter behind it and the
// domain never learns which one. Task builds no transport, relay, wake or ordering of its own (user rule 2026-12-25).
import { TaskServiceError } from '../errors.js';

/** A message taken from this machine's inbox. `payload` is UTF-8 text, exactly what the sender gave. */
export interface WireMessage {
	/** The id to hand to {@link TaskWire.ack}. */
	id: string;
	topic: string;
	/** The sending machine, as the transport names it. */
	peer: string;
	payload: string;
}

/**
 * `delivered`: the addressee has it. `queued`: the transport keeps it and delivers later (an off machine): NOT a failure, never send it
 * again. `duplicate`: the addressee already had this key.
 */
export interface SendReceipt {
	status: 'delivered' | 'queued';
	duplicate: boolean;
	/** The transport's own id of the message, when it has one. */
	id?: string;
}

export interface TaskWire {
	/** The configuration value that selects this transport. Ordering is the network layer's business, never the domain's. */
	readonly transport: string;
	/** Sends ONE message. The same `key` from this machine is the same message: a resend is a duplicate, never handled twice. */
	send(peer: string, topic: string, payload: string, key: string): Promise<SendReceipt>;
	/** Messages of one topic waiting here, oldest first. Read only: they stay until {@link ack}. */
	receive(topic: string): Promise<WireMessage[]>;
	/** The consumer is done (its own write is saved): the message leaves the inbox. */
	ack(id: string): Promise<void>;
}

/** The network layer failed or refused; `hint` has the fix. */
export class WireError extends TaskServiceError {}

/** No transport is configured: nothing is sent or read until one is chosen on purpose. */
export class NoTransportError extends WireError {
	constructor(known: readonly string[]) {
		super(
			'No task transport is configured, so nothing was sent or read.',
			`Set TASK_TRANSPORT to one of: ${known.join(', ')} (only "machine" is built, and it calls the machine CLI: send, inbox).`
		);
	}
}

/** A configuration value names no transport. */
export class UnknownTransportError extends WireError {
	constructor(value: string, known: readonly string[]) {
		super(
			`Unknown task transport "${value}".`,
			`Use one of: ${known.join(', ')}. It is the value of TASK_TRANSPORT (or --transport).`
		);
	}
}

/** A transport that is selectable but not built yet: loud, never a fallback to another one. */
export class TransportNotImplementedError extends WireError {
	constructor(transport: string, what: string) {
		super(
			`The "${transport}" task transport is not implemented yet (${what}).`,
			'Use TASK_TRANSPORT=machine (machine send / inbox), the only transport built today.'
		);
	}
}
