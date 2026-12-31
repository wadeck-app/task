// The WIRE protocol with the program that delivers messages, all of it here: a change on its side changes this file only.
// One JSON per line. In: {"v":1,"id","index","actor","command","stdin"?,"attachments"?:[{name,size,sha256,path}],"at","author","attempt","redelivery","catchup"}.
// Out: {"v":1,"claim":id} then {"v":1,"done":id,"result","reason"}. The command and the payload (`stdin`) are
// task's own message, defined once in task-core (distribution/actorMessage.ts). `at` is in SECONDS since the epoch (the delivering daemon's clock).

import type { DeliveredFile } from '@wadeck-app/task-service';

export const PROTOCOL_VERSION = 1;

export type AnswerResult = 'applied' | 'refused' | 'failed' | 'unavailable' | 'ignored';

export interface Delivery {
	v: 1;
	/** It becomes the id of the stamped operation and a file name. */
	id: string;
	/** Slot of the message in the delivering log: unique, increasing. */
	index: number;
	actor: string;
	command: string;
	stdin: string;
	/** Only when the message has files: all present and verified before delivery, read-only, gone after `done`. */
	attachments?: DeliveredFile[];
	at: number;
	author: string;
	attempt: number;
	redelivery: boolean;
	catchup: boolean;
}

export type ParsedDelivery =
	| { ok: true; delivery: Delivery }
	/** `id` absent: the line cannot be answered. */
	| { ok: false; id?: string; reason: string };

const MESSAGE_ID = /^[A-Za-z0-9_-]{8,64}$/;
/** Above this a time is not in seconds (the year 5138): milliseconds, most likely. */
const LATEST_SECONDS = 100_000_000_000;
function isDeliveredFile(value: unknown): value is DeliveredFile {
	const file = (value ?? {}) as Record<string, unknown>;
	return (
		['name', 'sha256', 'path'].every(key => typeof file[key] === 'string' && file[key] !== '') &&
		Number.isSafeInteger(file['size'])
	);
}

export function parseDelivery(line: string): ParsedDelivery {
	let value: unknown;
	try {
		value = JSON.parse(line);
	} catch {
		return { ok: false, reason: 'not JSON' };
	}
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false, reason: 'not an object' };
	const fields = { stdin: '', ...(value as Record<string, unknown>) } as Record<string, unknown>;
	const { id } = fields;
	// Printable and short, so it can be echoed back whatever else is wrong.
	if (typeof id !== 'string' || !/^[\x20-\x7e]{1,200}$/.test(id)) return { ok: false, reason: 'no readable id' };
	const problem = (reason: string): ParsedDelivery => ({ ok: false, id, reason });
	if (fields['v'] !== PROTOCOL_VERSION) return problem(`unknown protocol version: update task on this node`);
	if (!MESSAGE_ID.test(id)) return problem(`the message id does not match ${String(MESSAGE_ID)}: update task on this node`);
	for (const name of ['actor', 'command', 'stdin', 'author']) {
		if (typeof fields[name] !== 'string') return problem(`the field "${name}" must be a text`);
	}
	for (const name of ['redelivery', 'catchup']) {
		if (typeof fields[name] !== 'boolean') return problem(`the field "${name}" must be true or false`);
	}
	if (!Number.isSafeInteger(fields['attempt'])) return problem('the field "attempt" must be a whole number');
	const { index } = fields;
	if (!Number.isSafeInteger(index) || (index as number) < 0) {
		return problem('the field "index" must be a whole number from 0: update machine on this node');
	}
	const at = fields['at'];
	if (!Number.isSafeInteger(at) || (at as number) < 0 || (at as number) >= LATEST_SECONDS) {
		return problem('the field "at" must be a time in seconds since the epoch');
	}
	const { attachments } = fields;
	if (attachments !== undefined && !(Array.isArray(attachments) && attachments.every(isDeliveredFile))) {
		return problem('the field "attachments" must list {name, size, sha256, path}: update task on this node');
	}
	return { ok: true, delivery: fields as unknown as Delivery };
}

/**
 * The instant of the stamped operation. Several messages can carry the same second, and a storage recognises a replayed write by
 * this instant: the milliseconds come from the log `index`, so every node and every redelivery computes the same one. Messages of
 * one second are distinct and ordered, except across a multiple of 1000 of the index (the milliseconds wrap).
 */
export function stampTime({ at, index }: Pick<Delivery, 'at' | 'index'>): string {
	return new Date(at * 1000 + (index % 1000)).toISOString();
}

export function claimLine(id: string): string {
	return `${JSON.stringify({ v: PROTOCOL_VERSION, claim: id })}\n`;
}

export function doneLine(id: string, result: AnswerResult, reason: string): string {
	return `${JSON.stringify({ v: PROTOCOL_VERSION, done: id, result, reason })}\n`;
}
