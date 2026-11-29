// The idempotency key of a create: an opaque string the CALLER invents (a UUID is fine) and repeats when it re-runs a create whose answer
// it lost. Same project + same key + same content = the same task, never a second one. One definition for the CLI, the server and the
// remote client, so a key refused on one side is never accepted on the other.

export const IDEMPOTENCY_KEY_MIN = 8;
export const IDEMPOTENCY_KEY_MAX = 128;
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]+$/;

/** Why a value is not a usable key (a sentence naming the rule), or `undefined` when it is one. */
export function idempotencyKeyProblem(key: unknown): string | undefined {
	if (typeof key !== 'string') return 'the idempotency key must be a text';
	if (key.length < IDEMPOTENCY_KEY_MIN || key.length > IDEMPOTENCY_KEY_MAX) {
		return `the idempotency key has ${key.length} characters; it needs ${IDEMPOTENCY_KEY_MIN} to ${IDEMPOTENCY_KEY_MAX}`;
	}
	if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
		return 'the idempotency key may only hold letters, digits and the characters . _ : -';
	}
	return undefined;
}
