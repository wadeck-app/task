import { TaskClaimedError, TaskNotClaimedError, TaskReleaseRefusedError } from '@wadeck-app/task-core';
import { describeError } from '@wadeck-app/task-service';
import type { ErrorKind } from '@wadeck-app/task-service';

/** A request the route layer itself rejects (project selection, malformed query or body). */
export class RequestError extends Error {
	constructor(
		readonly status: number,
		message: string,
		readonly hint?: string,
		/** Extra fields merged into the JSON error body. */
		readonly extra?: Record<string, unknown>
	) {
		super(message);
		this.name = 'RequestError';
	}
}

export interface HttpErrorResult {
	status: number;
	body: Record<string, unknown>;
}

/** A failure answered as data to a view (see {@link toInlineError}); the structured details of the error come along. */
export interface InlineErrorBody {
	error: string;
	hint?: string;
	failed: true;
	httpStatus: number;
	errorText: string;
}

function withHint(
	error: string,
	hint: string | undefined,
	extra: Record<string, unknown> = {}
): Record<string, unknown> {
	return { error, ...(hint === undefined ? {} : { hint }), ...extra };
}

const STATUS_BY_KIND: Record<ErrorKind, number> = {
	'not-found': 404,
	ambiguous: 409,
	conflict: 409,
	invalid: 400,
	unsupported: 422,
	'rate-limited': 429,
	unavailable: 503,
	'distribution-failed': 502,
	'outcome-unknown': 504,
	internal: 500,
};

/** The next step of a refused assignee change, in the words of the task page (the CLI's hints name its flags). */
function assigneeHint(error: unknown): string | undefined {
	if (error instanceof TaskClaimedError) {
		return 'Use "Take over" or "Release".';
	}
	if (error instanceof TaskReleaseRefusedError) {
		return 'The page was out of date: check who holds the task now, then use "Release" again.';
	}
	return error instanceof TaskNotClaimedError ? 'Nothing to release: the task is assigned to nobody.' : undefined;
}

const AMBIGUOUS_HINT = 'Use a longer id prefix, or one of the full ids in "matches".';

/**
 * The single place where errors become HTTP answers: task-service classifies them (describeError), this maps the
 * kind to a status: 400 invalid input, 404 not found, 409 ambiguous prefix / state conflict, 500 everything else
 * (with its message). Structured data of the error (matches, valid values, suggestions) goes into the body.
 */
export function toHttpError(error: unknown): HttpErrorResult {
	if (error instanceof RequestError) {
		return { status: error.status, body: withHint(error.message, error.hint, error.extra) };
	}
	const described = describeError(error);
	// The task page shows three lines: the service message (with its ISO lease end) would push the next step out of sight.
	const message =
		error instanceof TaskClaimedError
			? `"${error.holder}" holds this task under a lease; nothing was changed`
			: described.message;
	const hint =
		described.kind === 'ambiguous' ? AMBIGUOUS_HINT : (assigneeHint(error) ?? described.hint);
	return { status: STATUS_BY_KIND[described.kind], body: withHint(message, hint, described.details) };
}

/** The message of a failure and the one line a view shows: message, then the hint when a form user can use it. */
function displayText(failure: HttpErrorResult): { message: string; errorText: string } {
	const { error, hint } = failure.body;
	const message = typeof error === 'string' ? error : `Request failed with status ${failure.status}.`;
	// "Send a JSON body {...}" explains the API to a caller writing requests; a form user has no body to fix.
	const useful = typeof hint === 'string' && hint !== '' && !hint.startsWith('Send ');
	// A message may already end with a period (boardConfig builds sentences): never print two.
	return { message, errorText: useful ? `${message.replace(/\.+$/, '')}. ${hint}` : message };
}

/**
 * The same failure for a form that must keep what was typed (`?formErrors=true`). The dsl-ui Form keeps its values only when
 * its action FAILS: a 200 counts as saved and the reload that follows resets the fields. The status stays, and `message`,
 * the field the shell reads for `$ctx.$actionError.<action>`, holds the line to show.
 */
export function toFormError(failure: HttpErrorResult): HttpErrorResult {
	return { status: failure.status, body: { ...failure.body, message: displayText(failure).errorText } };
}

/**
 * The same failure as a 200 answer for the views. The DSL shows nothing when a request fails (the answer of a failed
 * action is dropped, a failed source blanks the page), so a view that opts in with `?inlineErrors=true` gets the error
 * as data: `failed`, the original `httpStatus` and `errorText`, one line (message, then hint) ready to display.
 */
export function toInlineError(failure: HttpErrorResult): { status: number; body: InlineErrorBody } {
	const { message, errorText } = displayText(failure);
	return {
		status: 200,
		body: { ...failure.body, error: message, failed: true, httpStatus: failure.status, errorText },
	};
}
