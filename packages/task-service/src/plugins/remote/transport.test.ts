import { OutcomeUnknownError } from './transport.js';

describe('OutcomeUnknownError', () => {
	const cause = new Error('socket closed');
	const error = new OutcomeUnknownError(
		{ peer: 'shop', operation: 'task.create', sentAt: '2026-12-28T10:00:00Z' },
		cause
	);

	it('names the peer, the operation and the time, and forbids a blind resubmit', () => {
		expect(error.name).toBe('OutcomeUnknownError');
		expect(error.message).toBe(
			'outcome unknown: the connection to "shop" was lost after "task.create" was sent (2026-12-28T10:00:00Z); it may have been applied. Re-read on the peer before sending it again'
		);
	});

	it('keeps the facts and the cause', () => {
		expect(error).toMatchObject({ peer: 'shop', operation: 'task.create', sentAt: '2026-12-28T10:00:00Z' });
		expect(error.cause).toBe(cause);
	});
});
