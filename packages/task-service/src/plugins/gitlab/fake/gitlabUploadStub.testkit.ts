// A fetch that answers `POST /projects/:id/uploads` the way gitlab.com did when it was recorded (fixtures/live-upload.json) and passes
// every other request on to the fake GitLab. The shared mock does not model uploads (it answers 501 "not modelled", and its ledger
// accepts no behaviour that was not recorded), so the attachment tests use this stub instead; gitlabUploadFixture.test.ts keeps the
// stub and the recording together. Test-only.
import * as fs from 'node:fs';

export interface RecordedUpload {
	/** The multipart part `file`: its name, its mime type and its bytes. */
	filename: string;
	type: string;
	bytes: Uint8Array;
	/** The headers the client sent with it (the token is never kept). */
	contentType: string | null;
	hasToken: boolean;
}

export interface UploadStub {
	fetch: typeof fetch;
	uploads: RecordedUpload[];
	/** Every request that changes something, in order: `upload <name>` for an upload, `METHOD path` for the others. */
	order: string[];
	/** The next upload (after `skip` others went through) answers this instead of the recorded 201 (the body is sent as JSON). */
	failNext(response: { status: number; body: unknown; headers?: Record<string, string> }, skip?: number): void;
}

interface UploadFixture {
	upload: {
		request: { method: string; path: string; multipart: Array<{ name: string; filename: string; type: string }> };
		expect: { status: number; headers: Record<string, string>; body: Record<string, string> };
	};
}

export const UPLOAD_FIXTURE = new URL('../fixtures/live-upload.json', import.meta.url);

export function readUploadFixture(): UploadFixture {
	return JSON.parse(fs.readFileSync(UPLOAD_FIXTURE, 'utf8')) as UploadFixture;
}

/** `shot.png` becomes the alt text GitLab made of it (`shot`): the file name without its last extension. */
export const altOfFile = (name: string): string => name.replace(/\.[^.]+$/, '');

/** 32 hexadecimal digits that differ per upload, like the folder GitLab makes for a file. */
const folderOf = (n: number): string => n.toString(16).padStart(32, 'a');

export function uploadStub(real: typeof fetch = fetch): UploadStub {
	const fixture = readUploadFixture();
	const uploads: RecordedUpload[] = [];
	const order: string[] = [];
	const forced: Array<{ at: number; status: number; body: unknown; headers?: Record<string, string> }> = [];
	let counter = 0;

	const stub = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> => {
		const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
		const method = init?.method ?? 'GET';
		if (method === 'POST' && /\/projects\/[^/]+\/uploads$/.test(url.pathname)) {
			const body = init?.body;
			if (!(body instanceof FormData)) throw new Error('an upload must be a multipart FormData body');
			const file = body.get('file');
			if (file === null || typeof file === 'string') throw new Error('the multipart part "file" is missing');
			const headers = new Headers(init?.headers);
			const bytes = new Uint8Array(await file.arrayBuffer());
			uploads.push({
				filename: file.name,
				type: file.type,
				bytes,
				contentType: headers.get('content-type'),
				hasToken: headers.has('private-token') || headers.has('authorization'),
			});
			order.push(`upload ${file.name}`);
			const refusal = forced.find(entry => entry.at === uploads.length - 1);
			if (refusal !== undefined) {
				return new Response(JSON.stringify(refusal.body), {
					status: refusal.status,
					headers: { 'content-type': 'application/json', ...refusal.headers },
				});
			}
			counter += 1;
			const link = `/uploads/${folderOf(counter)}/${file.name}`;
			const answer = {
				id: 1550981480 + counter,
				alt: altOfFile(file.name),
				url: link,
				full_path: `/-/project/88721283${link}`,
				markdown: `![${altOfFile(file.name)}](${link})`,
			};
			return new Response(JSON.stringify(answer), {
				status: fixture.upload.expect.status,
				headers: { 'content-type': fixture.upload.expect.headers['content-type'] ?? 'application/json' },
			});
		}
		if (method !== 'GET' && !url.pathname.endsWith('/graphql')) order.push(`${method} ${url.pathname}`);
		return real(input, init);
	};

	return {
		fetch: stub as typeof fetch,
		uploads,
		order,
		failNext: (response, skip = 0) => {
			forced.push({ ...response, at: uploads.length + skip });
		},
	};
}
