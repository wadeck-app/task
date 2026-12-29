/** A failed call to the module's API, with the route's own hint when it gave one. */
export class ApiProblem extends Error {
	readonly hint: string | undefined;
	readonly status: number | undefined;

	constructor(message: string, hint?: string, status?: number) {
		super(message);
		this.name = 'ApiProblem';
		this.hint = hint;
		this.status = status;
	}
}

/** Whether an error is the cancellation of a request (the caller started a newer one): not a problem to show. */
export function isAbort(error: unknown): boolean {
	// A DOMException is not always an Error of this realm (jsdom), so only the name is trusted.
	return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

/** The text to show for any error: the message, then the hint of the route when there is one. */
export function problemText(error: unknown): string {
	if (error instanceof ApiProblem) {
		return error.hint ? `${error.message}${/[.!?]$/.test(error.message) ? ' ' : '. '}${error.hint}` : error.message;
	}
	return error instanceof Error ? error.message : String(error);
}

/** {@link problemText} without its closing full stops, to place inside a sentence of ours ("...: <problem>. Reload..."): no "..". */
export function problemClause(error: unknown): string {
	return problemText(error).replace(/[.\s]+$/, '');
}
