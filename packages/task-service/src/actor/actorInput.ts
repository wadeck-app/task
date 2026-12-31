// The payload of an actor message: the JSON input of ONE catalogue operation, validated again here whatever the sender checked.
import {
	ACTOR_FILE_OPERATIONS,
	ACTOR_INPUT_MAX_BYTES,
	ACTOR_OPERATIONS,
	OPERATION_CATALOGUE,
	actorPayloadProblem,
	checkAttachments,
	checkOperationInput,
	decodeActorPayload,
} from '@wadeck-app/task-core';
import type { ActorOperationName, CommentAttachment, OperationInputs } from '@wadeck-app/task-core';

export { ACTOR_INPUT_MAX_BYTES, ACTOR_MAX_DELETE_IDS, ACTOR_OPERATIONS } from '@wadeck-app/task-core';
export type { ActorOperationName } from '@wadeck-app/task-core';

export type ParsedActorInput = {
	[N in ActorOperationName]: { operation: N; input: OperationInputs[N] };
}[ActorOperationName];

/** The message is wrong: it is committed as refused, sending it again cannot help. */
export class ActorRefusedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ActorRefusedError';
	}
}

/** This node cannot apply it now (configuration, version): it stays at the head of the queue. */
export class ActorUnavailableError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ActorUnavailableError';
	}
}

/** `files`: the attachments that came with the message, never named by the payload. */
export function parseActorInput(
	operation: string,
	stdin: string,
	files: readonly CommentAttachment[] = []
): ParsedActorInput {
	if (!Object.hasOwn(OPERATION_CATALOGUE, operation)) {
		throw new ActorUnavailableError(`unknown operation "${operation.slice(0, 40)}": update task on this node`);
	}
	if (!(ACTOR_OPERATIONS as readonly string[]).includes(operation)) {
		throw new ActorRefusedError(`the operation "${operation}" is not carried by the actor`);
	}
	if (Buffer.byteLength(stdin, 'utf8') > ACTOR_INPUT_MAX_BYTES) {
		throw new ActorRefusedError(`the payload is over ${ACTOR_INPUT_MAX_BYTES} bytes`);
	}
	let input: unknown;
	try {
		input = JSON.parse(stdin);
	} catch {
		// The parse error would quote the payload.
		throw new ActorRefusedError('the payload is not JSON');
	}
	const decoded = decodeActorPayload(operation as ActorOperationName, input);
	if ('problem' in decoded) throw new ActorRefusedError(decoded.problem);
	input = decoded.input;
	const named = typeof input === 'object' && input !== null && Object.hasOwn(input, 'attachments');
	if (named) throw new ActorRefusedError(`${operation}.attachments: not carried by a payload`);
	if (files.length > 0) {
		if (!ACTOR_FILE_OPERATIONS.has(operation)) throw new ActorRefusedError(`${operation} takes no file`);
		checkAttachments(files);
		input = { ...(input as object), attachments: files };
	}
	checkOperationInput(operation as ActorOperationName, input);
	const fields = input as Record<string, unknown>;
	const { attachments: _files, ...payload } = fields;
	const problem = actorPayloadProblem(operation as ActorOperationName, payload);
	if (problem !== undefined) throw new ActorRefusedError(problem);
	return { operation, input: fields } as unknown as ParsedActorInput;
}
