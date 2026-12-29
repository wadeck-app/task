// The error-to-answer table of the actor: domain refusals = refused; environment, credential, config, rate limit, unreachable or
// unfit storage = unavailable; anything unlisted = failed, never refused.
import { ConfigSchemaError, ProjectError } from '@wadeck-app/project-sdk';
import {
	AssigneeExpectationError,
	BackendAuthError,
	BackendRejectedError,
	ConfigEditError,
	BackendTimeoutError,
	BackendUnreachableError,
	CommentNotFoundError,
	InvalidCommentTextError,
	InvalidOperationStampError,
	InvalidTaskFieldError,
	OperationInputError,
	RateLimitedError,
	StaleRevisionError,
	TaskConflictError,
	TaskNotFoundError,
	UnsupportedByBackendError,
} from '@wadeck-app/task-core';

import {
	InvalidLinkTypeError,
	InvalidStatusError,
	InvalidTaskTextError,
	InvalidTaskTypeError,
} from '../errors.js';
import { IdempotencyKeyReuseError, InvalidIdempotencyKeyError } from '../idempotency/idempotencyErrors.js';
import { PluginCreateError } from '../plugin-host/index.js';
import { PeerUnreachableError } from '../plugins/kinds.js';
import { describeError } from '../describeError.js';
import { ActorRefusedError, ActorUnavailableError } from './actorInput.js';

export interface ActorFailure {
	result: 'refused' | 'unavailable' | 'failed';
	reason: string;
}

const REFUSED = [
	ActorRefusedError,
	AssigneeExpectationError,
	BackendRejectedError,
	CommentNotFoundError,
	IdempotencyKeyReuseError,
	InvalidCommentTextError,
	InvalidIdempotencyKeyError,
	InvalidLinkTypeError,
	InvalidOperationStampError,
	InvalidStatusError,
	InvalidTaskFieldError,
	InvalidTaskTextError,
	InvalidTaskTypeError,
	OperationInputError,
	StaleRevisionError,
	TaskConflictError,
	TaskNotFoundError,
];

const UNAVAILABLE = [
	ActorUnavailableError,
	ConfigEditError,
	BackendAuthError,
	BackendTimeoutError,
	BackendUnreachableError,
	ConfigSchemaError,
	PeerUnreachableError,
	PluginCreateError,
	ProjectError,
	RateLimitedError,
	UnsupportedByBackendError,
];

const isOneOf = (error: unknown, classes: readonly (abstract new (...args: never[]) => unknown)[]): boolean =>
	classes.some(type => error instanceof type);

export function classifyActorFailure(error: unknown): ActorFailure {
	const result = isOneOf(error, REFUSED) ? 'refused' : isOneOf(error, UNAVAILABLE) ? 'unavailable' : 'failed';
	const { message, hint } = describeError(error);
	return { result, reason: hint === undefined ? message : `${message} (${hint})` };
}
