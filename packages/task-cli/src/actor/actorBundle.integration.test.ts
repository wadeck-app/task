// The shipped actor: the real bundle, run as a child process with its stdin, in an isolated environment.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { addProject, defaultRegistryDir } from '@wadeck-app/project-sdk';
import { ownConfigFile, resolveProject } from '@wadeck-app/task-service';
import { build } from 'esbuild';

import { createIsolatedCliEnv, spawnIsolated } from '../release/isolatedCliEnv.js';
import type { IsolatedCliEnv } from '../release/isolatedCliEnv.js';

describe('task-actor.cjs', () => {
	let dir: string;
	let bundle: string;
	let iso: IsolatedCliEnv;

	beforeAll(async () => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-actor-'));
		bundle = path.join(dir, 'task-actor.cjs');
		const source = (file: string): string => path.resolve(import.meta.dirname, '../../..', file);
		await build({
			entryPoints: [source('task-cli/src/actor/task-actor-entry.ts')],
			bundle: true,
			platform: 'node',
			target: 'node24',
			format: 'cjs',
			outfile: bundle,
			supported: { 'top-level-await': false },
			alias: {
				'@wadeck-app/task-core': source('task-core/src/index.ts'),
				'@wadeck-app/task-service': source('task-service/src/index.ts'),
			},
			define: { 'import.meta.url': '__importMetaUrl' },
			banner: { js: `const __importMetaUrl = require('node:url').pathToFileURL(__filename).href;` },
			logLevel: 'warning',
		});
		iso = createIsolatedCliEnv();
		const { id } = await addProject(defaultRegistryDir(iso.env), { name: 'bundled', path: dir });
		const config = ownConfigFile(resolveProject({ cwd: dir, projectRef: id, env: iso.env }).storage);
		fs.mkdirSync(path.dirname(config), { recursive: true });
		fs.writeFileSync(config, 'storage:\n  type: allowlist-distribute\n  options:\n    storage: { type: local }\n');
	}, 60_000);

	afterAll(() => {
		iso.cleanup();
		fs.rmSync(dir, { recursive: true, force: true });
	});

	it('applies a message, writes the protocol only on stdout and ends when stdin closes', () => {
		const message = {
			v: 1,
			id: 'proposal-bundle-1',
			index: 1,
			actor: 'task',
			command: 'task create -p bundled',
			stdin: JSON.stringify({ title: 'from the bundle', status: 'backlog' }),
			at: 1_800_000_000,
			author: 'machine-a',
			attempt: 1,
			redelivery: false,
			catchup: false,
		};
		const run = spawnIsolated(bundle, [], iso, { input: `${JSON.stringify(message)}\n` });

		expect(run.status, run.stderr).toBe(0);
		expect(run.stdout.trim().split('\n').map(line => JSON.parse(line) as object)).toEqual([
			{ v: 1, claim: message.id },
			{ v: 1, done: message.id, result: 'applied', reason: '' },
		]);
		expect(run.stderr).toContain('[task-actor] info id=proposal-bundle-1');
	});

	it('--self-check names the registry; an unknown argument is refused', () => {
		const check = spawnIsolated(bundle, ['--self-check'], iso);
		expect(check.status, check.stdout + check.stderr).toBe(0);
		expect(check.stdout).toContain(defaultRegistryDir(iso.env));
		const bad = spawnIsolated(bundle, ['--nope'], iso);
		expect(bad.status).toBe(2);
		expect(bad.stdout).toBe('');
	});
});
