import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { connect, createServer } from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { addProject, defaultRegistryDir, projectToolDir } from '@wadeck-app/project-sdk';
import { createLocalBackend } from '@wadeck-app/task-core';

/**
 * Builds the module with `app-core-cli package` and serves the result through a REAL app-core server
 * (`app-core-cli dev` boots app-core's own buildServer), then calls the routes over HTTP. backend.test.ts calls
 * the handlers directly, so it cannot see how the router fills `req.params`/`req.query`/`req.body`, nor whether
 * the packaged CJS bundle (task-core + task-service inlined) loads and runs.
 *
 * Only event-free mutations (labels, meta, type, parent, types, delete) and rejected requests are sent over HTTP: a
 * mutation that produces events (create, status, link, unlink) would run the REAL queue sink (`queue push`) on the
 * developer's machine, and the sink cannot be injected into a packaged server. Event delivery is covered in
 * backend.test.ts with a fake sink.
 */

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '../..');
const SERVER_START_TIMEOUT_MS = 30_000;
// packaging alone takes about 31 s here (measured 2026-12-27); 60 s failed twice in a parallel run (empty output, cause not proven)
const PACKAGE_TIMEOUT_MS = 180_000;
// Windows keeps handles on a folder for a moment after its process is gone: the teardown waits this long at most.
const TEARDOWN_BUDGET_MS = 10_000;

const cliPackageJson = createRequire(import.meta.url).resolve('@wadeck-app/app-core-cli/package.json');
const cliEntry = join(dirname(cliPackageJson), 'dist/cli.bundle.js');

let child: ChildProcess | undefined;
let workDir: string;
let projectDir: string;
let projectId: string;
let dataDir: string;
let baseUrl: string;
let taskId: string;

/** `app-core-cli package` into a folder outside the module (check refuses any other folder at the module root). */
function packageModule(out: string): void {
	try {
		execFileSync(
			process.execPath,
			[cliEntry, 'package', packageDir, '--out', out, '--version', '0.0.0-test-real-server'],
			{ encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: PACKAGE_TIMEOUT_MS, windowsHide: true }
		);
	} catch (err) {
		const failure = err as { stdout?: string; stderr?: string; message?: string; code?: string; signal?: string };
		// an empty stdout/stderr is a kill (timeout) or a spawn error: name it instead of printing nothing
		throw new Error(
			`app-core-cli package failed (${failure.message ?? 'no message'}, code ${String(failure.code)}, signal ${String(failure.signal)}):\n${failure.stdout ?? ''}${failure.stderr ?? ''}`
		);
	}
}

/** A free port chosen by the OS: app-core-cli refuses APP_CORE_PORT=0 (a port must be 1 to 65535). */
function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const probe = createServer();
		probe.on('error', reject);
		probe.listen(0, '127.0.0.1', () => {
			const { port } = probe.address() as { port: number };
			probe.close(() => resolve(port));
		});
	});
}

async function startServer(builtModule: string, xdgConfigHome: string): Promise<string> {
	const port = await freePort();
	return new Promise((resolve, reject) => {
		let output = '';
		const timer = setTimeout(
			() =>
				reject(
					new Error(
						`app-core-cli dev did not print its URL within ${SERVER_START_TIMEOUT_MS} ms. Output so far:\n${output}`
					)
				),
			SERVER_START_TIMEOUT_MS
		);
		// node + the CLI file, no shell: child.kill() reaches the real server process
		child = spawn(process.execPath, [cliEntry, 'dev', builtModule], {
			windowsHide: true,
			// A free port found by freePort(), never the developer's real app-core on 4850.
			// XDG_CONFIG_HOME: the module reads the shared project registry in <xdg>/project, so the fixture registry, not the real one.
			// HOME/USERPROFILE/APPDATA follow so nothing the server resolves from the home folder is the developer's real one;
			// QUEUE_SDK_OFF=1 keeps the queue SDK from ever reaching a real queue.
			env: {
				...process.env,
				APP_CORE_PORT: String(port),
				XDG_CONFIG_HOME: xdgConfigHome,
				HOME: dirname(xdgConfigHome),
				USERPROFILE: dirname(xdgConfigHome),
				APPDATA: join(dirname(xdgConfigHome), 'AppData', 'Roaming'),
				LOCALAPPDATA: join(dirname(xdgConfigHome), 'AppData', 'Local'),
				QUEUE_SDK_OFF: '1',
			},
		});
		const onData = (chunk: Buffer): void => {
			output += chunk.toString();
			const match = /app-core-cli dev: (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
			if (match) {
				clearTimeout(timer);
				resolve(match[1]!);
			}
		};
		child.stdout?.on('data', onData);
		child.stderr?.on('data', onData);
		child.on('error', err => {
			clearTimeout(timer);
			reject(err);
		});
		child.on('exit', code => {
			clearTimeout(timer);
			reject(new Error(`app-core-cli dev exited early (code ${code}). Output:\n${output}`));
		});
	});
}

function sleep(ms: number): Promise<void> {
	return new Promise(resolve => setTimeout(resolve, ms));
}

/** True once nothing accepts connections on the port (ECONNREFUSED), false if it still answers at the deadline. */
async function waitPortFree(port: number, deadline: number): Promise<boolean> {
	for (;;) {
		const free = await new Promise<boolean>(resolve => {
			const socket = connect({ port, host: '127.0.0.1' });
			socket.once('connect', () => {
				socket.destroy();
				resolve(false);
			});
			socket.once('error', () => resolve(true));
		});
		if (free) return true;
		if (Date.now() >= deadline) {
			console.warn(`[realServer teardown] port ${port} still answers at the end of the teardown budget`);
			return false;
		}
		await sleep(100);
	}
}

/**
 * rmSync with exponential backoff (50 ms doubling, capped at 1 s) until the deadline. A folder that cannot be removed
 * is a warning naming it, never a failed suite: the test results are already in.
 */
async function removeWithBackoff(dir: string, deadline: number): Promise<void> {
	let delay = 50;
	for (;;) {
		try {
			rmSync(dir, { recursive: true, force: true });
			return;
		} catch (error) {
			if (Date.now() + delay >= deadline) {
				console.warn(
					`[realServer teardown] could not remove the temp dir, delete it by hand: ${dir} (${error instanceof Error ? error.message : String(error)})`
				);
				return;
			}
			await sleep(delay);
			delay = Math.min(delay * 2, 1_000);
		}
	}
}

describe('the packaged module through a real app-core server', () => {
	beforeAll(
		async () => {
			workDir = mkdtempSync(join(tmpdir(), 'app-module-task-real-server-'));
			const xdg = join(workDir, 'xdg');
			projectDir = join(workDir, 'proj');
			mkdirSync(projectDir, { recursive: true });
			// app-core-cli schedules a detached updater from this config dir: without `autoUpdate: false` it installs a
			// real app-core-cli globally and recreates `xdg` after the teardown removed it (see vitest.setup.ts).
			mkdirSync(join(xdg, 'app-core-cli'), { recursive: true });
			writeFileSync(join(xdg, 'app-core-cli', 'config.yml'), 'autoUpdate: false\n');
			// The fixture registry: one project, registered with the SDK as `project add` does; its data and config live in the registry.
			const registryDir = defaultRegistryDir({ XDG_CONFIG_HOME: xdg });
			projectId = (await addProject(registryDir, { name: 'proj', aliases: [], path: projectDir })).id;
			const configDir = projectToolDir(registryDir, projectId, 'task', 'config');
			mkdirSync(configDir, { recursive: true });
			writeFileSync(join(configDir, 'config.yml'), 'statuses:\n  - backlog\n  - done\n');
			dataDir = projectToolDir(registryDir, projectId, 'task', 'data');
			taskId = (
				await createLocalBackend(join(dataDir, 'tasks')).create({
					title: 'seeded over the filesystem',
					status: 'backlog',
				})
			).id;
			const builtModule = join(workDir, 'module');
			packageModule(builtModule);
			baseUrl = await startServer(builtModule, xdg);
		},
		SERVER_START_TIMEOUT_MS + PACKAGE_TIMEOUT_MS + 5_000
	);

	afterAll(
		async () => {
			const deadline = Date.now() + TEARDOWN_BUDGET_MS;
			if (child && child.exitCode === null) {
				const exited = new Promise<void>(resolveExit => child!.once('exit', () => resolveExit()));
				child.kill();
				// Windows: the folder stays locked until the server has really exited (EPERM with app-core-cli 2026.10.24).
				const exitedInTime = await Promise.race([
					exited.then(() => true),
					sleep(TEARDOWN_BUDGET_MS).then(() => false),
				]);
				if (!exitedInTime) {
					console.warn(
						`[realServer teardown] app-core-cli dev (pid ${child.pid}) did not exit within ${TEARDOWN_BUDGET_MS} ms after kill(); its folder may stay: ${workDir}`
					);
				}
			}
			// The process can be gone while its port still answers (or the handles are not released) for a few ms.
			if (baseUrl !== undefined) await waitPortFree(Number(new URL(baseUrl).port), deadline);
			await removeWithBackoff(workDir, deadline);
		},
		TEARDOWN_BUDGET_MS * 2 + 5_000
	);

	async function call(
		method: string,
		path: string,
		body?: unknown
	): Promise<{ status: number; body: Record<string, any> }> {
		const response = await fetch(`${baseUrl}/api/modules/task${path}`, {
			method,
			...(body === undefined
				? {}
				: { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
		});
		return { status: response.status, body: (await response.json()) as Record<string, any> };
	}

	const q = (): string => `project=${projectId}`;

	it('GET /projects lists the registry project', async () => {
		const { status, body } = await call('GET', '/projects');
		expect(status).toBe(200);
		expect(body['projects']).toEqual([
			{
				id: projectId,
				name: 'proj',
				favorite: false,
				priority: 'normal',
				path: projectDir,
				exists: true,
				openCount: 1,
				error: null,
				href: `/modules/task/tasks/p/${projectId}`,
			},
		]);
	});

	it('GET /tasks reads ?project from the real query string and returns the seeded task', async () => {
		const { status, body } = await call('GET', `/tasks?${q()}`);
		expect(status).toBe(200);
		expect(body['tasks'].map((t: { id: string }) => t.id)).toEqual([taskId]);
	});

	it('GET /tasks without ?project uses the only registered project', async () => {
		const { status, body } = await call('GET', '/tasks');
		expect(status).toBe(200);
		expect(body['project']).toEqual({ id: projectId, name: 'proj', path: projectDir });
	});

	it('GET /tasks/:id hands the real id param (by prefix) to the handler', async () => {
		const { status, body } = await call('GET', `/tasks/${taskId.slice(0, 8)}?${q()}`);
		expect(status).toBe(200);
		expect(body['task']['id']).toBe(taskId);
	});

	it('GET /tasks/:id answers 404 naming the unknown id (not "undefined")', async () => {
		const { status, body } = await call('GET', `/tasks/nope?${q()}`);
		expect(status).toBe(404);
		expect(body['error']).toBe('Task not found: nope');
	});

	it('GET /summary counts the seeded task', async () => {
		const { status, body } = await call('GET', '/summary');
		expect(status).toBe(200);
		expect(body).toMatchObject({ scope: 'all', open: 1, total: 1, skipped: [] });
	});

	it('a folder is no project reference: 404 no project matches, with the hint to use the id, name or alias', async () => {
		const { status, body } = await call('GET', `/tasks?project=${encodeURIComponent(projectDir)}`);
		expect(status).toBe(404);
		expect(body['error']).toContain(`no project matches '${projectDir}'`);
		expect(body['hint']).toContain('id, name or alias');
	});

	it('POST /tasks with an invalid body is a 400 (the JSON body reaches the handler), creating nothing', async () => {
		const { status, body } = await call('POST', `/tasks?${q()}`, { description: '' });
		expect(status).toBe(400);
		expect(body['hint']).toContain('description');
	});

	it('POST /tasks/:id/status with an unknown status is a 400 with the valid ones', async () => {
		const { status, body } = await call('POST', `/tasks/${taskId}/status?${q()}`, { status: 'dnoe' });
		expect(status).toBe(400);
		expect(body['validStatuses']).toEqual(['backlog', 'done']);
		expect(body['suggestions']).toEqual(['done']);
	});

	it('POST then DELETE a label: body, id param and the URL-decoded :label param all arrive', async () => {
		const added = await call('POST', `/tasks/${taskId}/labels?${q()}`, { label: 'needs review' });
		expect(added.status).toBe(200);
		expect(added.body['task']['labels']).toEqual(['needs review']);
		const removed = await call('DELETE', `/tasks/${taskId}/labels/${encodeURIComponent('needs review')}?${q()}`);
		expect(removed.status).toBe(200);
		expect(removed.body['task']['labels'] ?? []).toEqual([]);
	});

	it('DELETE /tasks/:id/links reads type and target from the real query string (409: no such link)', async () => {
		const { status, body } = await call('DELETE', `/tasks/${taskId}/links?${q()}&type=blockedBy&target=${taskId}`);
		expect(status).toBe(409);
		expect(body['error']).toContain('is not blockedBy');
	});

	describe('hierarchy, links, types, meta and delete (event-free routes)', () => {
		let childId: string;

		beforeAll(async () => {
			childId = (
				await createLocalBackend(join(dataDir, 'tasks')).create({ title: 'child seeded', status: 'backlog' })
			).id;
		});

		it('POST /tasks/:id/parent reads the id param and the JSON body, then GET /tree, /children and /ancestors show it', async () => {
			const set = await call('POST', `/tasks/${childId}/parent?${q()}`, { parent: taskId.slice(0, 8) });
			expect(set.status).toBe(200);
			expect(set.body['task']['parentId']).toBe(taskId);

			const tree = await call('GET', `/tree?${q()}`);
			expect(tree.status).toBe(200);
			expect(tree.body['rows'].map((r: { id: string; depth: number }) => [r.id, r.depth])).toEqual([
				[taskId, 0],
				[childId, 1],
			]);

			const children = await call('GET', `/tasks/${taskId}/children?${q()}&recursive=true`);
			expect(children.body['children'][0]).toMatchObject({ id: childId, children: [] });

			const ancestors = await call('GET', `/tasks/${childId}/ancestors?${q()}`);
			expect(ancestors.body['ancestors'].map((a: { id: string }) => a.id)).toEqual([taskId]);
		});

		it('GET /tasks/:id/links answers the (empty) link rows of a task', async () => {
			const { status, body } = await call('GET', `/tasks/${childId}/links?${q()}`);
			expect(status).toBe(200);
			expect(body).toMatchObject({ id: childId, rows: [] });
		});

		it('types: POST adds, GET lists, POST /tasks/:id/type validates against them, DELETE removes (and 404s on a typo)', async () => {
			expect((await call('POST', `/types?${q()}`, { name: 'bug' })).body['types']).toEqual(['bug']);
			expect((await call('GET', `/types?${q()}`)).body['rows']).toEqual([{ name: 'bug' }]);
			const bad = await call('POST', `/tasks/${childId}/type?${q()}`, { type: 'bugg' });
			expect(bad.status).toBe(400);
			const good = await call('POST', `/tasks/${childId}/type?${q()}`, { type: 'bug' });
			expect(good.body['task']['type']).toBe('bug');
			const typo = await call('DELETE', `/types/bugg?${q()}`);
			expect(typo.status).toBe(404);
			const removed = await call('DELETE', `/types/bug?${q()}`);
			expect(removed.body['types']).toEqual([]);
		});

		it('POST /tasks/:id/meta then GET /tasks/:id shows the metadata rows', async () => {
			const set = await call('POST', `/tasks/${childId}/meta?${q()}`, { key: 'owner', value: 'ann' });
			expect(set.status).toBe(200);
			const detail = await call('GET', `/tasks/${childId}?${q()}`);
			expect(detail.body['metaRows']).toEqual([{ key: 'owner', value: 'ann' }]);
		});

		it('POST /tasks/deletion-plans previews (open), and the sensitive DELETE /tasks is refused by the host without the PIN token', async () => {
			const plan = await call('POST', `/tasks/deletion-plans?${q()}`, { ids: [childId] });
			expect(plan.status).toBe(200);
			expect(plan.body).toMatchObject({ count: 1 });
			// The host gates the route before the module sees it: no PIN set on this test server (403 pin-not-set), or a PIN and no token (401).
			const refused = await call('DELETE', `/tasks?${q()}`, { ids: [childId] });
			expect([401, 403], JSON.stringify(refused.body)).toContain(refused.status);
			expect(JSON.stringify(refused.body)).toMatch(/pin-not-set|elevation-required/);
		});

		it('DELETE /tasks with confirm:true and no token deletes nothing: the child is still there', async () => {
			const refused = await call('DELETE', `/tasks?${q()}`, { ids: [childId], confirm: true });
			expect([401, 403], JSON.stringify(refused.body)).toContain(refused.status);
			expect((await call('GET', `/tasks/${childId}?${q()}`)).status).toBe(200);
			// The handler behind the gate (confirmation, deletion, 404 afterwards) is covered at handler level: sensitive.routes.test.ts and backend.test.ts.
		});
	});
});
