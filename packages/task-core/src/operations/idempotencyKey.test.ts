import { describe, expect, it } from 'vitest';

import { IDEMPOTENCY_KEY_MAX, IDEMPOTENCY_KEY_MIN, idempotencyKeyProblem } from './idempotencyKey.js';

describe('idempotencyKeyProblem', () => {
	it('accepts a UUID, the bounds and every allowed character', () => {
		expect(idempotencyKeyProblem('3f2b6c1e-8d44-4f0a-9a57-0c1d2e3f4a5b')).toBeUndefined();
		expect(idempotencyKeyProblem('a'.repeat(IDEMPOTENCY_KEY_MIN))).toBeUndefined();
		expect(idempotencyKeyProblem('a'.repeat(IDEMPOTENCY_KEY_MAX))).toBeUndefined();
		expect(idempotencyKeyProblem('Az09._:-Az09')).toBeUndefined();
	});

	it('refuses a key that is too short or too long, saying the length and the bounds', () => {
		expect(idempotencyKeyProblem('a'.repeat(IDEMPOTENCY_KEY_MIN - 1))).toBe(
			'the idempotency key has 7 characters; it needs 8 to 128'
		);
		expect(idempotencyKeyProblem('a'.repeat(IDEMPOTENCY_KEY_MAX + 1))).toContain('129 characters');
	});

	it('refuses a character outside the allowed set, a space and a non-text value', () => {
		expect(idempotencyKeyProblem('abcdefgh ijkl')).toContain('letters, digits');
		expect(idempotencyKeyProblem('abcdefgh/ijkl')).toContain('letters, digits');
		// An accented letter built from its code (233), so the source stays ASCII.
		expect(idempotencyKeyProblem(`abcd${String.fromCharCode(233)}fgh`)).toContain('letters, digits');
		expect(idempotencyKeyProblem(12345678)).toBe('the idempotency key must be a text');
		expect(idempotencyKeyProblem(undefined)).toBe('the idempotency key must be a text');
	});
});
