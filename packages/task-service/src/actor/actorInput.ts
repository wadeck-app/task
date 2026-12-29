// The payload of an actor message: the JSON input of ONE catalogue operation, validated again here whatever the sender checked.
import {
	ACTOR_INPUT_MAX_BYTES,
	ACTOR_OPERATIONS,
	OPERATION_CATALOGUE,
	actorPayloadProblem,
	checkOperationInput,
	decodeActorPayload,
} from '@wadeck-app/task-core';
import type { ActorOperationName, OperationInputs } from '@wadeck-app/task-core';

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

export function parseActorInput(operation: string, stdin: string): ParsedActorInput {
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
	checkOperationInput(operation as ActorOperationName, input);
	const fields = input as Record<string, unknown>;
	const problem = actorPayloadProblem(operation as ActorOperationName, fields);
	if (problem !== undefined) throw new ActorRefusedError(problem);
	return { operation, input: fields } as unknown as ParsedActorInput;
}
