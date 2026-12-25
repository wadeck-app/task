// The two documents of the worker loop, as FLOW defines them (agent-fleet docs/flow-request-format.md, v:1, pushed 861d8e70). Task is the
// requester: it ENCODES a request and DECODES the result, from that spec and the example copies in the tests, with no shared package.
// The documents say nothing about transport or ordering.
import { WireError } from './wire.js';

/** Machine topics: request to the worker, result back. The documents are flow's; these two names are the carrier's (machine message rights). */
export const TOPIC_REQUEST = 'flow-request';
export const TOPIC_RESULT = 'flow-result';
/** The limit of one document (and of `machine send`). */
export const MAX_DOCUMENT_BYTES = 16 * 1024;

const REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;
const STATUSES = ['completed', 'failed', 'cancelled', 'refused'] as const;
export type FlowResultStatus = (typeof STATUSES)[number];

/** What a task puts in `ref`: returned unchanged by flow, so the result finds its task (and its project) again. */
export interface TaskRef {
	kind: 'task';
	id: string;
	key?: string;
	/** The registry id of the task's project on the coordinator. */
	project?: string;
}

export interface FlowRequest {
	v: 1;
	kind: 'flow-request';
	requestId: string;
	flow: string;
	project: string;
	params: Record<string, string>;
	requester: string;
	ref: TaskRef;
	createdAt: string;
}

export interface FlowResult {
	v: 1;
	kind: 'flow-result';
	requestId: string;
	status: FlowResultStatus;
	comment: string;
	executionId?: string;
	outputs?: Record<string, string>;
	ref?: Record<string, unknown>;
	by: string;
	finishedAt: string;
}

export class InvalidRequestError extends WireError {}
export class MalformedResultError extends WireError {}

export function encodeRequest(request: FlowRequest): string {
	const problems: string[] = [];
	if (!REQUEST_ID.test(request.requestId)) problems.push('requestId must be 1 to 64 characters of letters, digits, ".", "_" and "-"');
	if (request.requester.length === 0 || request.requester.length > 80) problems.push('requester must be 1 to 80 characters');
	if (request.flow === '') problems.push('flow is empty');
	if (request.project === '') problems.push('project is empty');
	if (Buffer.byteLength(JSON.stringify(request.ref), 'utf8') > 1024) problems.push('ref is over 1 KiB');
	if (problems.length > 0) {
		throw new InvalidRequestError(
			`The flow request is not valid: ${problems.join('; ')}.`,
			'Fix the option named above and run the command again.'
		);
	}
	const text = JSON.stringify(request);
	const bytes = Buffer.byteLength(text, 'utf8');
	if (bytes > MAX_DOCUMENT_BYTES) {
		throw new InvalidRequestError(
			`The flow request is ${bytes} bytes, over the ${MAX_DOCUMENT_BYTES} bytes a document may have.`,
			'Shorten the description or send fewer params: the request is refused, never cut.'
		);
	}
	return text;
}

function bad(why: string): never {
	throw new MalformedResultError(
		`A received flow result is not valid: ${why}.`,
		'It was left in the inbox (not acknowledged). Check that flow on the worker is up to date, or drop it with: machine inbox ack <id>'
	);
}

function stringMap(value: unknown, name: string): Record<string, string> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return bad(`"${name}" must be an object`);
	for (const v of Object.values(value)) if (typeof v !== 'string') return bad(`"${name}" must hold strings only`);
	return value as Record<string, string>;
}

function text(value: unknown, name: string): string {
	if (typeof value !== 'string' || value === '') return bad(`"${name}" must be a non-empty string`);
	return value;
}

/** Strict: an unknown `v`, `kind` or `status` is refused with its name, never guessed. */
export function decodeResult(payload: string): FlowResult {
	let raw: unknown;
	try {
		raw = JSON.parse(payload);
	} catch {
		return bad('not JSON');
	}
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return bad('not an object');
	const o = raw as Record<string, unknown>;
	if (o['v'] !== 1) return bad(`version ${String(o['v'])} is not supported (this task reads 1)`);
	if (o['kind'] !== 'flow-result') return bad(`kind "${String(o['kind'])}" is not "flow-result"`);
	const status = o['status'];
	if (!STATUSES.includes(status as FlowResultStatus)) return bad(`status "${String(status)}" is unknown (${STATUSES.join(', ')})`);
	const comment = o['comment'];
	if (typeof comment !== 'string') return bad('"comment" must be a string');
	const executionId = o['executionId'];
	if (executionId !== undefined && typeof executionId !== 'string') return bad('"executionId" must be a string');
	const ref = o['ref'];
	if (ref !== undefined && (typeof ref !== 'object' || ref === null || Array.isArray(ref))) return bad('"ref" must be an object');
	return {
		v: 1,
		kind: 'flow-result',
		requestId: text(o['requestId'], 'requestId'),
		status: status as FlowResultStatus,
		comment,
		by: text(o['by'], 'by'),
		finishedAt: text(o['finishedAt'], 'finishedAt'),
		...(executionId === undefined ? {} : { executionId }),
		...(o['outputs'] === undefined ? {} : { outputs: stringMap(o['outputs'], 'outputs') }),
		...(ref === undefined ? {} : { ref: ref as Record<string, unknown> }),
	};
}
