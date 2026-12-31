// Keeps the upload stub (gitlabUploadStub.testkit.ts) and the recorded exchange (fixtures/live-upload.json) together: the stub answers the
// same status, the same keys and the same shapes of values as gitlab.com did when the exchange was recorded (2026-12-05, one
// `task comment --attach` run). A change to the stub that the recording does not show fails here.
import { FakeGitLab } from './fakeGitLab.testkit.js';
import { WRITE_STATUSES, makeGitLabBackend, writeStatusMap } from '../backend/gitlabBackend.testkit.js';
import { readUploadFixture, uploadStub } from './gitlabUploadStub.testkit.js';

const normalize = (value: unknown): unknown => {
	if (typeof value === 'number') return '<n>';
	if (typeof value !== 'string') return value;
	return value.replace(/[0-9a-f]{32}/g, '<hex32>').replace(/\/project\/\d+\//, '/project/<n>/');
};

describe('the upload stub against the recorded exchange', () => {
	it('answers the recorded status, keys and value shapes for the recorded file', async () => {
		const fixture = readUploadFixture();
		const fake = await FakeGitLab.start({});
		try {
			const stub = uploadStub();
			const t = makeGitLabBackend(fake, {
				statuses: WRITE_STATUSES,
				options: { statusMap: writeStatusMap() },
				client: { fetch: stub.fetch },
			});

			const answer = await t.client.upload('/projects/42/uploads', {
				name: 'shot.png',
				mimeType: 'image/png',
				bytes: new Uint8Array([137, 80, 78, 71]),
			});

			// the client keeps the relative address only; the full answer is read from the stub through a direct call
			expect(answer.url).toMatch(/^\/uploads\/[0-9a-f]{32}\/shot\.png$/);
			const form = new FormData();
			form.append('file', new Blob([new Uint8Array([1])], { type: 'image/png' }), 'shot.png');
			const raw = await stub.fetch(`${fake.baseUrl}/projects/42/uploads`, { method: 'POST', body: form });
			const body = (await raw.json()) as Record<string, unknown>;
			expect(raw.status).toBe(fixture.upload.expect.status);
			expect(Object.keys(body).sort()).toEqual(Object.keys(fixture.upload.expect.body).sort());
			for (const [key, shape] of Object.entries(fixture.upload.expect.body)) {
				expect(normalize(body[key]), key).toBe(shape);
			}
			expect(fixture.upload.request.multipart).toEqual([
				{ name: 'file', filename: 'shot.png', type: 'image/png' },
			]);
		} finally {
			await fake.stop();
		}
	});
});
