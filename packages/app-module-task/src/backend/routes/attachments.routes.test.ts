// The files kept with a local task: GET /tasks/:id/attachments/:n answers the bytes, the detail lists them with a url.
import * as fs from 'node:fs';
import * as path from 'node:path';

import { setup, STATUSES_YML } from '../testing/routeHarness.js';
import type { Harness } from '../testing/routeHarness.js';

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

let h: Harness;
let project: string;

beforeEach(async () => {
	h = setup();
	project = await h.world.createProject('alpha', { configYml: STATUSES_YML });
});
afterEach(() => h.world.cleanup());

async function taskWithImage(): Promise<string> {
	const created = await h.call('POST /tasks', { query: { project }, body: { description: 'Shot' } });
	const id = created.body['task'].id as string;
	const source = path.join(h.world.root, 'shot.png');
	fs.writeFileSync(source, PNG);
	// The module has no route that takes a file yet: the file is stored through the CLI's use case, like `task attach`.
	const { attachFiles } = await import('@wadeck-app/task-service');
	const { openProject } = await import('../projects/projects.js');
	await attachFiles(openProject(project), {
		id,
		attachments: [{ name: 'shot.png', mimeType: 'image/png', bytes: new Uint8Array(PNG), alt: 'the shot' }],
	});
	return id;
}

describe('GET /tasks/:id/attachments/:n', () => {
	it('answers the bytes with their content type, private caching and nosniff', async () => {
		const id = await taskWithImage();

		const answer = await h.call('GET /tasks/:id/attachments/:n', { params: { id, n: '1' }, query: { project } });

		expect(answer.status).toBe(200);
		expect(Buffer.from(answer.body as unknown as Uint8Array).equals(PNG)).toBe(true);
		expect(answer.headers!['content-type']).toBe('image/png');
		expect(answer.headers!['cache-control']).toBe('private, max-age=3600');
		expect(answer.headers!['x-content-type-options']).toBe('nosniff');
	});

	it('the detail lists the files with the url of each (no absolute path needed by the page)', async () => {
		const id = await taskWithImage();

		const { body } = await h.call('GET /tasks/:id', { params: { id }, query: { project } });

		expect(body['hasAttachments']).toBe(true);
		expect(body['attachmentCount']).toBe(1);
		expect(body['attachmentRows'][0]).toMatchObject({ name: 'shot.png', alt: 'shot.png - the shot', mimeType: 'image/png' });
		expect(body['attachmentRows'][0].url).toContain(`/tasks/${id}/attachments/1?project=`);
	});

	it('a task without files has no rows', async () => {
		const created = await h.call('POST /tasks', { query: { project }, body: { description: 'Plain' } });
		const id = created.body['task'].id as string;

		const { body } = await h.call('GET /tasks/:id', { params: { id }, query: { project } });

		expect(body['hasAttachments']).toBe(false);
		expect(body['attachmentRows']).toEqual([]);
	});

	it.each(['0', '2', 'x', '-1'])('number %s is a 404 that says how to list them', async n => {
		const id = await taskWithImage();

		const answer = await h.call('GET /tasks/:id/attachments/:n', { params: { id, n }, query: { project } });

		expect(answer.status).toBe(404);
		expect(answer.body['hint']).toContain('task show');
	});

	it('a file that vanished from the disk is a 404 with the fix, not a crash', async () => {
		const id = await taskWithImage();
		const { body } = await h.call('GET /tasks/:id', { params: { id }, query: { project } });
		const stored = (body['task'].attachments[0] as { path: string }).path;
		fs.rmSync(stored);

		const answer = await h.call('GET /tasks/:id/attachments/:n', { params: { id, n: '1' }, query: { project } });

		expect(answer.status).toBe(404);
		expect(answer.body['hint']).toContain('task attach');
	});
});
