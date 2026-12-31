// The images of a comment on the gitlab storage: one upload per image BEFORE the comment, the markdown of the comment, the refusals
// before any request, the refused upload that posts nothing, the comment that fails after the uploads, and the token that appears
// nowhere. The upload answer is the RECORDED one (fixtures/live-upload.json, see gitlabUploadStub.testkit.ts): the shared mock does not
// model uploads.
import {
	BackendRejectedError,
	InvalidCommentTextError,
	PartialWriteError,
	TaskNotFoundError,
	UnsupportedByBackendError,
	COMMENT_TEXT_MAX,
} from '@wadeck-app/task-core';
import type { CommentAttachment } from '@wadeck-app/task-core';

import { FakeGitLab } from '../fake/fakeGitLab.testkit.js';
import { WRITE_STATUSES, makeGitLabBackend, writeStatusMap } from './gitlabBackend.testkit.js';
import type { TestBackend } from './gitlabBackend.testkit.js';
import { GitLabPermissionError } from '../api/gitlabClient.js';
import { uploadStub } from '../fake/gitlabUploadStub.testkit.js';
import type { UploadStub } from '../fake/gitlabUploadStub.testkit.js';

let fake: FakeGitLab;
let t: TestBackend;
let stub: UploadStub;

beforeEach(async () => {
	fake = await FakeGitLab.start({});
	stub = uploadStub();
	t = makeGitLabBackend(fake, {
		statuses: WRITE_STATUSES,
		options: { statusMap: writeStatusMap() },
		client: { fetch: stub.fetch, maxWaitMs: 0 },
	});
	await t.backend.create({ title: 'With images', status: 'backlog' });
	stub.order.length = 0;
	fake.requests.length = 0;
});

afterEach(async () => {
	await fake.stop();
});

const image = (name: string, bytes: number[] = [137, 80, 78, 71, 0, 255, 128], alt?: string): CommentAttachment => ({
	name,
	mimeType: name.endsWith('.jpg') ? 'image/jpeg' : 'image/png',
	bytes: new Uint8Array(bytes),
	...(alt === undefined ? {} : { alt }),
});

const failure = async (call: () => Promise<unknown>): Promise<Error> => {
	try {
		await call();
	} catch (error) {
		return error as Error;
	}
	throw new Error('expected a failure');
};

const everything = (error: Error): string =>
	JSON.stringify({ message: error.message, ...(error as unknown as Record<string, unknown>), stack: error.stack });

const changes = (): string[] => stub.order.map(entry => entry.replace(/\/api\/v4\/projects\/[^/]+/, ''));

describe('a comment with images', () => {
	it('declares the capability', () => {
		expect(t.backend.capabilities.commentAttachments).toBe(true);
	});

	it('uploads every image BEFORE the comment is created, then posts one note naming them with the address GitLab gave', async () => {
		const result = await t.backend.addComment('1', 'see the screens', {
			attachments: [image('login.png'), image('logout.jpg')],
		});

		expect(changes()).toEqual(['upload login.png', 'upload logout.jpg', 'POST /issues/1/notes']);
		const first = `/uploads/${'a'.repeat(31)}1/login.png`;
		const second = `/uploads/${'a'.repeat(31)}2/logout.jpg`;
		expect(result.attachments).toEqual([
			{ name: 'login.png', alt: 'login.png', url: first },
			{ name: 'logout.jpg', alt: 'logout.jpg', url: second },
		]);
		expect(result.comment.text).toBe(`see the screens\n\n![login.png](${first})\n![logout.jpg](${second})`);
		expect(fake.notes(1).filter(note => !note.system)).toHaveLength(1);
	});

	it('sends the raw bytes in the multipart part "file", with its mime type, and the token as for every request', async () => {
		const bytes = [0, 1, 2, 255, 254, 253, 10, 13, 0];

		await t.backend.addComment('1', 'x', { attachments: [image('a b&c.png', bytes)] });

		expect(stub.uploads).toHaveLength(1);
		const upload = stub.uploads[0]!;
		expect([...upload.bytes]).toEqual(bytes);
		expect(upload.filename).toBe('a b&c.png');
		expect(upload.type).toBe('image/png');
		// fetch writes the multipart boundary itself: no content-type is set by the client (a JSON one would break the upload).
		expect(upload.contentType).toBeNull();
		expect(upload.hasToken).toBe(true);
	});

	it('uses the alt of the attachment, and replaces a reference in the text instead of appending the image twice', async () => {
		const result = await t.backend.addComment('1', 'before\n![the login](./shots/login.png)\nafter', {
			attachments: [image('login.png', undefined, 'unused alt'), image('extra.png', undefined, 'extra image')],
		});

		expect(result.comment.text).toBe(
			`before\n![the login](/uploads/${'a'.repeat(31)}1/login.png)\nafter\n\n![extra image](/uploads/${'a'.repeat(31)}2/extra.png)`
		);
	});

	it('accepts an image without any text', async () => {
		const result = await t.backend.addComment('1', '', { attachments: [image('only.png')] });

		expect(result.comment.text).toBe(`![only.png](/uploads/${'a'.repeat(31)}1/only.png)`);
	});

	it('leaves a comment without images exactly as before: one POST, no upload', async () => {
		await t.backend.addComment('1', 'plain text', { attachments: [] });

		expect(stub.uploads).toEqual([]);
		expect(changes()).toEqual(['POST /issues/1/notes']);
	});
});

describe('what is refused before any request that changes something', () => {
	it.each([
		['an empty file', [image('empty.png', [])], /"empty.png" is empty/],
		[
			'a name that is not an image',
			[{ ...image('notes.txt'), mimeType: 'text/plain' }],
			/not an image task can attach/,
		],
		['two files with one name', [image('a.png'), image('a.png')], /two attachments are named/],
	])('%s', async (_name, attachments, message) => {
		const error = await failure(() => t.backend.addComment('1', 'x', { attachments }));

		expect(error).toBeInstanceOf(InvalidCommentTextError);
		expect(error.message).toMatch(message);
		expect(fake.requests).toEqual([]);
	});

	it('a body that would be too long with the image lines: refused with the figures, nothing uploaded', async () => {
		const error = await failure(() =>
			t.backend.addComment('1', 'x'.repeat(COMMENT_TEXT_MAX - 5), { attachments: [image('a.png')] })
		);

		expect(error).toBeInstanceOf(InvalidCommentTextError);
		expect(stub.uploads).toEqual([]);
		expect(fake.requests).toEqual([]);
	});

	it('a text line that GitLab would run as a quick action: refused, nothing uploaded', async () => {
		const error = await failure(() => t.backend.addComment('1', 'fine\n/close', { attachments: [image('a.png')] }));

		expect(error.message).toMatch(/quick action/i);
		expect(stub.uploads).toEqual([]);
		expect(changes()).toEqual([]);
	});

	it('an unknown task: not found, and nothing was uploaded', async () => {
		const error = await failure(() => t.backend.addComment('999', 'x', { attachments: [image('a.png')] }));

		expect(error).toBeInstanceOf(TaskNotFoundError);
		expect(stub.uploads).toEqual([]);
	});

	it('an author is refused as before (GitLab writes as the user of the token)', async () => {
		const error = await failure(() =>
			t.backend.addComment('1', 'x', { author: 'ann', attachments: [image('a.png')] })
		);

		expect(error).toBeInstanceOf(UnsupportedByBackendError);
		expect(stub.uploads).toEqual([]);
	});
});

describe('a refused upload posts nothing and says which image, which status, what to do', () => {
	it('403 insufficient_granular_scope: names the permission Markdown Upload: Create and posts no note', async () => {
		stub.failNext({
			status: 403,
			// The shape GitLab prints for a denied fine-grained call (recorded 2026-11-09 for other permissions; seen for this one live 2026-11-28).
			body: {
				error: 'insufficient_granular_scope',
				error_description:
					'Access denied: This operation requires a fine-grained personal access token with the following project permissions: [Markdown Upload: Create].',
			},
		});

		const error = await failure(() => t.backend.addComment('1', 'x', { attachments: [image('a.png')] }));

		expect(error).toBeInstanceOf(GitLabPermissionError);
		expect(error.message).toContain('Markdown Upload: Create');
		expect((error as BackendRejectedError).hint).toContain('Markdown Upload: Create');
		expect(changes()).toEqual(['upload a.png']);
		expect(fake.notes(1).filter(note => !note.system)).toEqual([]);
	});

	it.each([
		[400, 'bad request'],
		[413, 'too large'],
		[422, 'unprocessable'],
	])('%i: the file, the status and the reason are named, no note is posted', async (status, message) => {
		stub.failNext({ status, body: { message } });

		const error = await failure(() => t.backend.addComment('1', 'x', { attachments: [image('big.png')] }));

		expect(error).toBeInstanceOf(BackendRejectedError);
		expect(error.message).toContain('"big.png"');
		expect(error.message).toContain(`HTTP ${status}`);
		expect(error.message).toContain(message);
		expect(changes()).toEqual(['upload big.png']);
		expect(fake.notes(1).filter(note => !note.system)).toEqual([]);
	});

	it('a second image refused: the first is named as already uploaded and unreferenced, and no note is posted', async () => {
		stub.failNext({ status: 422, body: { message: 'unprocessable' } }, 1);

		const error = await failure(() =>
			t.backend.addComment('1', 'x', { attachments: [image('a.png'), image('b.png')] })
		);

		expect(error).toBeInstanceOf(BackendRejectedError);
		expect(error.message).toContain('"b.png"');
		expect((error as BackendRejectedError).hint).toContain(
			'1 image already uploaded (a.png) stay in the GitLab project, unreferenced'
		);
		expect(changes()).toEqual(['upload a.png', 'upload b.png']);
		expect(fake.notes(1).filter(note => !note.system)).toEqual([]);
	});

	it('a 201 without the address of the image is an error naming the file, not a comment with a broken link', async () => {
		const real = stub.fetch;
		const broken = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
			const url = String(input);
			if ((init?.method ?? 'GET') === 'POST' && url.endsWith('/uploads')) {
				return new Response(JSON.stringify({ id: 1, alt: 'a' }), {
					status: 201,
					headers: { 'content-type': 'application/json' },
				});
			}
			return real(input, init);
		}) as typeof fetch;
		const tt = makeGitLabBackend(fake, {
			statuses: WRITE_STATUSES,
			options: { statusMap: writeStatusMap() },
			client: { fetch: broken, maxWaitMs: 0 },
		});

		const error = await failure(() => tt.backend.addComment('1', 'x', { attachments: [image('a.png')] }));

		expect(error.message).toMatch(/upload of "?a\.png"?|upload of a\.png/);
		expect(fake.notes(1).filter(note => !note.system)).toEqual([]);
	});

	it('a rate limit too long to wait: the file and HTTP 429 are named, no note is posted', async () => {
		stub.failNext({ status: 429, body: 'Retry later', headers: { 'retry-after': '600' } });

		const error = await failure(() => t.backend.addComment('1', 'x', { attachments: [image('a.png')] }));

		expect(error).toBeInstanceOf(BackendRejectedError);
		expect(error.message).toContain('"a.png"');
		expect(error.message).toContain('429');
		expect(fake.notes(1).filter(note => !note.system)).toEqual([]);
	});
});

describe('a comment that fails after the uploads', () => {
	it('is a PartialWriteError naming the uploaded images that stay unreferenced, and the same command again uploads again', async () => {
		fake.failNext({ status: 500, method: 'POST', body: { message: 'boom' } });

		const error = await failure(() =>
			t.backend.addComment('1', 'x', { attachments: [image('a.png'), image('b.png')] })
		);

		expect(error).toBeInstanceOf(PartialWriteError);
		const partial = error as PartialWriteError;
		expect(partial.applied.join('\n')).toContain('a.png');
		expect(partial.applied.join('\n')).toContain('b.png');
		// a 500 may have been applied: the error says where to look
		expect(partial.notApplied).toHaveLength(1);
		expect(partial.notApplied[0]).toContain('the comment itself (it may have been created: check ');
		expect(partial.notApplied[0]).toContain('/-/issues/1');
		expect(partial.hint).toContain('stay in the GitLab project, unreferenced');
		expect(changes().slice(0, 3)).toEqual(['upload a.png', 'upload b.png', 'POST /issues/1/notes']);
	});

	it('a note refused for good (400): the comment itself is not applied, nothing says it may exist', async () => {
		fake.failNext({ status: 400, method: 'POST', body: { message: { note: ["can't be blank"] } } });

		const error = await failure(() => t.backend.addComment('1', 'x', { attachments: [image('a.png')] }));

		expect(error).toBeInstanceOf(PartialWriteError);
		expect((error as PartialWriteError).notApplied).toEqual(['the comment itself']);
		expect(fake.notes(1).filter(note => !note.system)).toEqual([]);
	});
});

describe('the token', () => {
	it('appears in no error message, hint or stack of a refused upload', async () => {
		stub.failNext({ status: 422, body: { message: `unprocessable ${fake.token}` } });

		const error = await failure(() => t.backend.addComment('1', 'x', { attachments: [image('a.png')] }));

		expect(everything(error)).not.toContain(fake.token);
	});
});
