// `task cli register`: the allow set of the machine-transport projects is OFFERED (one line, one JSON field), never submitted.
import { describe, expect, it, vi } from 'vitest';

import { allowSetNotice, readMachineProjects } from '../appcore/AllowSetNotice.js';
import { runAppCoreCommand, type AppCoreCommandDeps } from './AppCoreCommand.js';

function deps(overrides: Partial<AppCoreCommandDeps> = {}): AppCoreCommandDeps {
	return {
		resolveManifest: vi.fn(() => '/abs/app-module/manifest.json'),
		register: vi.fn(async () => ({ ok: true, status: 'registered', message: 'app-core: module "task" registered' })),
		unregister: vi.fn(async () => ({ ok: true, status: 'unregistered', message: 'app-core: module "task" removed' })),
		machineProjects: () => projects(),
		...overrides,
	};
}

const projects = (...names: string[]) => ({
	projects: names.map((name, index) => ({ id: `id${index}`, name, peers: ['thinkcentre'] })),
	unreadable: [],
	registryProblem: null,
});

describe('task cli register: the allow set line', () => {
	it('no machine project: the answer of app-core alone, no extra line', async () => {
		const result = await runAppCoreCommand('register', false, deps());

		expect(result).toEqual({ exitCode: 0, output: 'app-core: module "task" registered' });
	});

	it('one machine project: ONE extra line naming the command and the project', async () => {
		const result = await runAppCoreCommand('register', false, deps({ machineProjects: () => projects('shop') }));

		expect(result.exitCode).toBe(0);
		expect(result.output.split('\n')).toEqual([
			'app-core: module "task" registered',
			'1 project uses the machine transport: run task strategy allow-entries -p shop once per peer to see the allow entry to sign (one entry per peer covers all projects).',
		]);
	});

	it('several machine projects: the count, and the first project as the example', async () => {
		const result = await runAppCoreCommand(
			'register',
			false,
			deps({ machineProjects: () => projects('shop', 'blog', 'docs') })
		);

		expect(result.output).toContain(
			'3 projects use the machine transport: run task strategy allow-entries -p shop once per peer'
		);
	});

	it('a project name that needs quoting is quoted', async () => {
		const result = await runAppCoreCommand('register', false, deps({ machineProjects: () => projects('my shop') }));

		expect(result.output).toContain('-p "my shop" once per peer');
	});

	it('an unreadable project is skipped: the line names it after the readable ones, and the JSON lists it', async () => {
		const report = {
			projects: projects('shop').projects,
			unreadable: [{ id: 'x1', name: 'broken', reason: 'unknown key' }],
			registryProblem: null,
		};

		const text = await runAppCoreCommand('register', false, deps({ machineProjects: () => report }));
		const json = await runAppCoreCommand('register', true, deps({ machineProjects: () => report }));

		expect(text.output).toContain('1 project uses the machine transport');
		// the project that could not be read is named in the line too: it may need an entry (never dropped silently)
		expect(text.output).toContain('1 project could not be read (broken: unknown key)');
		expect(JSON.parse(json.output)).toMatchObject({ allowSet: { unreadable: [{ name: 'broken' }] } });
	});

	it('a reader that throws is said (what failed, and the retry); the registration stays a success', async () => {
		const result = await runAppCoreCommand(
			'register',
			false,
			deps({
				machineProjects: () => {
					throw new Error('registry.json is not valid JSON');
				},
			})
		);

		expect(result.exitCode).toBe(0);
		expect(result.output).toContain(
			'allow set: the machine-transport projects could not be listed (registry.json is not valid JSON)'
		);
		expect(result.output).toContain('task cli register');
	});

	it('--json: allowSet carries the projects with their peers, next to the unchanged keys', async () => {
		const result = await runAppCoreCommand('register', true, deps({ machineProjects: () => projects('shop') }));

		expect(JSON.parse(result.output)).toEqual({
			ok: true,
			status: 'registered',
			message: 'app-core: module "task" registered',
			allowSet: {
				projects: [{ id: 'id0', name: 'shop', peers: ['thinkcentre'] }],
				unreadable: [],
				registryProblem: null,
			},
		});
	});

	it('a failed registration prints only the error; unregister says nothing of the allow set', async () => {
		const refused = deps({
			machineProjects: () => projects('shop'),
			register: vi.fn(async () => ({ ok: false, status: 'refused', message: 'app-core: refused' })),
		});

		expect((await runAppCoreCommand('register', false, refused)).output).toBe('Error: app-core: refused');
		const unregistered = await runAppCoreCommand('unregister', true, deps({ machineProjects: () => projects('shop') }));
		expect(JSON.parse(unregistered.output)).toEqual({
			ok: true,
			status: 'unregistered',
			message: 'app-core: module "task" removed',
		});
	});
});

describe('the notice of the update (same one line, read by the CLI process after the updater)', () => {
	it('is the same sentence as register, and absent when no project needs an entry', () => {
		expect(allowSetNotice(projects())).toBeUndefined();
		expect(allowSetNotice(projects('shop', 'blog'))).toBe(
			'2 projects use the machine transport: run task strategy allow-entries -p shop once per peer to see the allow entry to sign (one entry per peer covers all projects).'
		);
	});

	it('says that the registry could not be read instead of staying silent', () => {
		const report = readMachineProjects(() => ({ projects: [], unreadable: [], registryProblem: 'registry is damaged' }));

		expect(allowSetNotice(report)).toContain('could not be listed (registry is damaged)');
	});

	it('names the projects whose config could not be read when no readable one uses the transport', () => {
		const unreadable = [{ id: 'abcd1234', name: 'broken', reason: 'no peer' }];

		expect(allowSetNotice({ projects: [], unreadable, registryProblem: null })).toContain(
			'1 project could not be read (broken: no peer)'
		);
	});
});
