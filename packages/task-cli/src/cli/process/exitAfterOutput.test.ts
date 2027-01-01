import { Writable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';

import { exitAfterOutput } from './exitAfterOutput.js';

describe('exitAfterOutput', () => {
	it('exits only once a slow stream took everything written before', async () => {
		let written = 0;
		const slow = new Writable({
			write(chunk: Buffer, _encoding, done) {
				setImmediate(() => {
					written += chunk.length;
					done();
				});
			},
		});
		let atExit = -1;
		slow.write('x'.repeat(200_000));

		await exitAfterOutput(0, [slow], () => {
			atExit = written;
		});

		expect(atExit).toBe(200_000);
	});

	it('still exits with the code when the reader has left', async () => {
		const closed = new Writable({ write: (_chunk, _encoding, done) => done(new Error('EPIPE')) });
		const exit = vi.fn();
		closed.write('lost');

		await exitAfterOutput(1, [closed], exit);

		expect(exit).toHaveBeenCalledWith(1);
	});
});
