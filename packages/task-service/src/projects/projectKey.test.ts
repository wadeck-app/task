import * as fs from 'node:fs';
import * as path from 'node:path';

import { setKey } from '@wadeck-app/project-sdk';

import { openResolvedProject } from '../context/openContext.js';
import { listKnownProjects } from './knownProjects.js';
import { inspectKnownProjects } from './projectsHealth.js';
import { resolveProject } from './resolveProject.js';
import { createSharedRegistrySandbox } from '../testing/testHelpers.js';
import type { SharedRegistrySandbox } from '../testing/testHelpers.js';

let sandbox: SharedRegistrySandbox;

beforeEach(() => {
	sandbox = createSharedRegistrySandbox();
});

afterEach(() => {
	sandbox.cleanup();
});

describe('the registry project key reaches the context', () => {
	it('resolveProject, listKnownProjects and the opened contexts carry it; a project without key has none', async () => {
		const shop = await sandbox.register('shop', sandbox.dir('shop-dir'));
		await sandbox.register('plain', sandbox.dir('plain-dir'));
		await setKey(sandbox.registryDir, 'shop', 'SHOP');

		const resolved = resolveProject({ cwd: sandbox.root, projectRef: 'shop', env: sandbox.env });
		expect(resolved.key).toBe('SHOP');
		expect(openResolvedProject(resolved).project.key).toBe('SHOP');

		const known = listKnownProjects({ env: sandbox.env }).projects;
		expect(known.find(project => project.id === shop.id)?.key).toBe('SHOP');
		const plain = known.find(project => project.name === 'plain')!;
		expect('key' in plain).toBe(false);

		const inspected = inspectKnownProjects({ env: sandbox.env }).entries;
		expect(inspected.find(entry => entry.known.name === 'shop')?.context?.project.key).toBe('SHOP');
		expect(inspected.find(entry => entry.known.name === 'plain')?.context?.project).not.toHaveProperty('key');
	});

	it('SHOP-1 then names the task of a numbered local project, through the registry storage', async () => {
		await sandbox.register('shop', sandbox.dir('shop-dir'));
		await setKey(sandbox.registryDir, 'shop', 'SHOP');
		const resolved = resolveProject({ cwd: sandbox.root, projectRef: 'shop', env: sandbox.env });
		fs.mkdirSync(resolved.storage.dataDir, { recursive: true });
		fs.writeFileSync(
			path.join(resolved.storage.dataDir, 'task-index.json'),
			JSON.stringify({ tasks: [], typesMirrored: true, nextNumber: 1 })
		);

		const ctx = openResolvedProject(resolved);
		const created = await ctx.store.create({ title: 'first', status: 'backlog' });

		expect((await ctx.store.findByPrefix('SHOP-1')).id).toBe(created.id);
		await ctx.dispose?.();
	});
});
