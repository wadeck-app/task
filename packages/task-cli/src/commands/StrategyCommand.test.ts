import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { defaultRegistryDir, setRemote } from '@wadeck-app/project-sdk';
import { ownConfigFile, renderGithubTokenGuide } from '@wadeck-app/task-service';

import { runTaskCommand } from '../TaskIndex.js';

// The machine CLI of the machine running the tests is not looked at: what `machine --help` says about batch-allow is set by each test.
const batch = vi.hoisted(() => ({ support: { state: 'absent' } as { state: string; message?: string; fix?: string } }));
vi.mock('@wadeck-app/task-service', async importOriginal => ({
	...(await importOriginal<typeof import('@wadeck-app/task-service')>()),
	detectBatchAllow: vi.fn(() => Promise.resolve(batch.support)),
}));
import { type RegisteredTestProject, registerTestProject } from '../tests/testHelpers.js';

let tmpDir: string;
let project: RegisteredTestProject;
let stderr: string[];

beforeEach(async () => {
	tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-strategy-cmd-'));
	project = await registerTestProject(path.join(tmpDir, 'shop'));
	stderr = [];
	vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
		stderr.push(String(chunk));
		return true;
	});
});

afterEach(() => {
	fs.rmSync(tmpDir, { recursive: true, force: true });
});

/** Adds a strategy section to the own config layer of the project. */
function writeStrategy(yml: string): void {
	const file = ownConfigFile(project.storage);
	fs.appendFileSync(file, `\n${yml}`);
}

describe('task strategy help <topic>', () => {
	async function outsideRun(args: string[]): Promise<{ exitCode: number; output: string }> {
		const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'task-strategy-cmd-'));
		try {
			return await runTaskCommand(args, outside);
		} finally {
			fs.rmSync(outside, { recursive: true, force: true });
		}
	}

	it('help github prints the token guide and needs no project', async () => {
		const result = await outsideRun(['strategy', 'help', 'github']);

		expect(result.exitCode).toBe(0);
		expect(result.output).toBe(renderGithubTokenGuide());
		expect(result.output).toContain('1. Create the token');
		expect(result.output).toContain('4. When the token is refused');
	});

	it('help without a topic lists the topics, exit 0', async () => {
		const result = await outsideRun(['strategy', 'help']);

		expect(result.exitCode).toBe(0);
		expect(result.output).toContain('task strategy help github');
	});

	it('an unknown topic is an error listing the valid ones', async () => {
		const result = await outsideRun(['strategy', 'help', 'gitlab']);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('unknown help topic: gitlab');
		expect(result.output).toContain('Valid topics: github');
	});

	it('an unknown topic with --json is {error, hint}', async () => {
		const result = await outsideRun(['strategy', 'help', 'nope', '--json']);

		expect(result.exitCode).toBe(1);
		expect(JSON.parse(result.output)).toEqual({
			error: 'unknown help topic: nope',
			hint: expect.stringContaining('Valid topics: github'),
		});
	});

	it('an extra argument after the topic is refused', async () => {
		const result = await outsideRun(['strategy', 'help', 'github', 'more']);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('unexpected argument: more');
	});

	it('task strategy --help points to the guide and to the other token sections', async () => {
		const result = await outsideRun(['strategy', '--help']);

		expect(result.output).toContain('task strategy help github');
	});
});

describe('task strategy: help and arguments', () => {
	it.each([[['strategy']], [['strategy', '--help']]])('%j prints the help and needs no project', async args => {
		const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'task-strategy-cmd-'));
		try {
			const result = await runTaskCommand(args, outside);

			expect(result.exitCode).toBe(0);
			expect(result.output).toContain('task strategy show [-p <project>] [--json]');
			expect(result.output).toContain('task strategy check [-p <project>] [--json]');
		} finally {
			fs.rmSync(outside, { recursive: true, force: true });
		}
	});

	it('an unknown subcommand is an error naming the valid ones, before any project is looked up', async () => {
		const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'task-strategy-cmd-'));
		try {
			const result = await runTaskCommand(['strategy', 'set', 'github'], outside);

			expect(result.exitCode).toBe(1);
			expect(result.output).toBe('Error: unknown task strategy subcommand: set\nValid subcommands: show, check, allow-entries');
		} finally {
			fs.rmSync(outside, { recursive: true, force: true });
		}
	});

	it('an extra argument is refused with the usage', async () => {
		const result = await runTaskCommand(['strategy', 'show', 'github'], project.dir);

		expect(result.exitCode).toBe(1);
		expect(result.output).toBe(
			'Error: unexpected argument: github\nUsage: task strategy show [-p <project>] [--json]'
		);
	});

	it('a folder in no registered project is the usual error, with the fix', async () => {
		const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'task-strategy-cmd-'));
		try {
			const result = await runTaskCommand(['strategy', 'check'], outside);

			expect(result.exitCode).toBe(1);
			expect(result.output).toContain('no project in scope');
			expect(result.output).toContain('project add');
		} finally {
			fs.rmSync(outside, { recursive: true, force: true });
		}
	});

	it('-p selects the project from anywhere', async () => {
		const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'task-strategy-cmd-'));
		try {
			const result = await runTaskCommand(['strategy', 'show', '-p', project.name, '--json'], outside);

			expect(result.exitCode).toBe(0);
			expect((JSON.parse(result.output) as { project: { id: string } }).project.id).toBe(project.id);
		} finally {
			fs.rmSync(outside, { recursive: true, force: true });
		}
	});
});

describe('task strategy show', () => {
	it('a project without a strategy section: local by default, nothing warned', async () => {
		const result = await runTaskCommand(['strategy', 'show'], project.dir);

		expect(result.exitCode).toBe(0);
		expect(result.output).toContain(`Project:   ${project.name} (${project.id})`);
		expect(result.output).toContain(
			'Strategy:  local (plugins.local.default), default: the config has no strategy section'
		);
		expect(result.output).toContain('Fidelity:  strict');
		expect(result.output).toContain(`Data:      ${project.storage.dataDir}`);
		expect(result.output).toContain('Fills:     none');
		expect(result.output).toContain('Tokens:    none');
		expect(result.output).toMatch(/hierarchy\s+native\s+unlimited/);
		expect(result.output).toMatch(/linkTypes\s+native\s+blockedBy, duplicateOf, causedBy/);
		expect(stderr.join('')).toBe('');
	});

	it('a declared local strategy says it is configured', async () => {
		writeStrategy('strategy:\n    type: local\n    fidelity: degrade\n');

		const result = await runTaskCommand(['strategy', 'show'], project.dir);

		expect(result.output).toContain('Strategy:  local (plugins.local.default), configured in');
		expect(result.output).toContain('Fidelity:  degrade');
	});

	it('--json is the report: strategy, fidelity, fills, capabilities', async () => {
		const result = await runTaskCommand(['strategy', 'show', '--json'], project.dir);

		const report = JSON.parse(result.output) as Record<string, unknown>;
		expect(report).toMatchObject({
			declared: false,
			type: 'local',
			ref: 'plugins.local.default',
			kind: 'local',
			fidelity: 'strict',
			fills: [],
			tokens: [],
		});
		expect((report['capabilities'] as unknown[]).length).toBe(19);
	});

	it('creates nothing in the data folder', async () => {
		await runTaskCommand(['strategy', 'show'], project.dir);

		expect(fs.existsSync(project.storage.dataDir)).toBe(false);
	});

	it('type: gitlab without its options fails loudly with the file and the key, exit 1, and the fix', async () => {
		writeStrategy('strategy:\n    type: gitlab\n');

		const result = await runTaskCommand(['strategy', 'show'], project.dir);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain(
			`Error: ${ownConfigFile(project.storage)}: strategy.options.project: required (the path group/project, group/subgroup/project, or the numeric id)`
		);
		expect(result.output).toContain('Options of plugins.gitlab.default: project, baseUrl, tokenEnv');
	});

	it('--json error is {error, hint}', async () => {
		writeStrategy('strategy:\n    type: gitlab\n');

		const result = await runTaskCommand(['strategy', 'show', '--json'], project.dir);

		expect(result.exitCode).toBe(1);
		const body = JSON.parse(result.output) as { error: string; hint: string };
		expect(body.error).toContain('strategy.options.project: required');
		expect(body.hint).toContain('Options of plugins.gitlab.default');
	});
});

describe('task strategy check', () => {
	it('a project without a strategy section passes: exit 0, every line ok', async () => {
		const result = await runTaskCommand(['strategy', 'check'], project.dir);

		expect(result.exitCode).toBe(0);
		expect(result.output).toContain(`Strategy check for ${project.name} (${project.id})`);
		expect(result.output).toMatch(/config\s+ok\s+.*no strategy section, local by default/);
		expect(result.output).toMatch(/strategy\s+ok\s+local \(plugins\.local\.default\), fidelity strict/);
		expect(result.output).toMatch(/data\s+ok\s+.*not created yet: the first write creates it/);
		expect(result.output).toMatch(/writable\s+ok/);
		expect(result.output).toMatch(/tasks\s+ok\s+0 tasks/);
		expect(result.output).toContain('Result: ok (0 errors, 0 warnings)');
		expect(result.output).toMatch(/hierarchy\s+native\s+unlimited/);
		expect(fs.existsSync(project.storage.dataDir)).toBe(false);
	});

	it('counts the tasks of a project that has some', async () => {
		await runTaskCommand(['new', 'first task'], project.dir);
		await runTaskCommand(['new', 'second task'], project.dir);

		const result = await runTaskCommand(['strategy', 'check'], project.dir);

		expect(result.output).toMatch(/tasks\s+ok\s+2 tasks \(backlog 2\)/);
	});

	it('--json is the check: ok, errors, warnings, lines, report', async () => {
		const result = await runTaskCommand(['strategy', 'check', '--json'], project.dir);

		const body = JSON.parse(result.output) as {
			ok: boolean;
			errors: number;
			warnings: number;
			lines: Array<{ name: string }>;
		};
		expect(result.exitCode).toBe(0);
		expect(body).toMatchObject({ ok: true, errors: 0, warnings: 0 });
		expect(body.lines.map(line => line.name)).toEqual(['config', 'strategy', 'data', 'writable', 'tasks']);
	});

	it('a broken config is exit 1 with the error as a line and its fix, nothing else checked', async () => {
		writeStrategy('strategy:\n    type: gitlab\n');

		const result = await runTaskCommand(['strategy', 'check'], project.dir);

		expect(result.exitCode).toBe(1);
		expect(result.output).toMatch(/config\s+error\s+.*strategy\.options\.project: required/);
		expect(result.output).toContain('fix: Options of plugins.gitlab.default');
		expect(result.output).toContain('Result: FAILED (1 error, 0 warnings)');
		expect(result.output).not.toMatch(/tasks\s+ok/);
	});

	it('a literal credential is exit 1 with the tokenEnv fix', async () => {
		writeStrategy('strategy:\n    options:\n        token: abc\n');

		const result = await runTaskCommand(['strategy', 'check'], project.dir);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('strategy.options.token: a credential must not be written in the config file');
		expect(result.output).toContain('tokenEnv: <VARIABLE_NAME>');
	});

	it('--json on a failure keeps the structure and the exit code', async () => {
		writeStrategy('strategy:\n    type: gitlab\n');

		const result = await runTaskCommand(['strategy', 'check', '--json'], project.dir);

		expect(result.exitCode).toBe(1);
		const body = JSON.parse(result.output) as {
			ok: boolean;
			errors: number;
			lines: Array<{ status: string; fix?: string }>;
		};
		expect(body.ok).toBe(false);
		expect(body.lines[0]).toMatchObject({ status: 'error' });
		expect(body.lines[0]!.fix).toBeDefined();
	});
});

describe('task strategy show: a machine transport that takes its peer and project from the registry', () => {
	const MACHINE = '0b9f2c1e-6a3d-4c52-9f10-7d2e8a4b5c63';
	const MACHINE_TRANSPORT = [
		'strategy:',
		'    type: remote',
		'    options:',
		'        transport:',
		'            type: machine',
		'            options:',
		'                wake: never',
		'',
	].join('\n');

	it('says which options come from the registry entry of the project, and the registry values are the ones shown', async () => {
		writeStrategy(MACHINE_TRANSPORT);
		await setRemote(defaultRegistryDir(process.env), project.id, { machine: MACHINE, id: 'shop-box' });

		const result = await runTaskCommand(['strategy', 'show'], project.dir);

		expect(result.exitCode).toBe(0);
		expect(result.output).toContain(MACHINE);
		expect(result.output).toContain('shop-box');
		expect(result.output).toContain(
			'peer and project: from the registry entry of this project (project remote), not from the config file'
		);
	});

	it('describes the machine transport in its own words: no HTTP, no token, an admin-signed allow entry', async () => {
		writeStrategy(MACHINE_TRANSPORT);
		await setRemote(defaultRegistryDir(process.env), project.id, { machine: MACHINE, id: 'shop-box' });

		const result = await runTaskCommand(['strategy', 'show'], project.dir);

		expect(result.output).toContain('through the machine CLI');
		expect(result.output).toContain('no token');
		expect(result.output).not.toContain('HTTP/JSON');
		expect(result.output).not.toContain('Plain HTTP: trusted LAN only');
	});

	it('without a registry remote it is an error with the fix (exit 1), never a silent default', async () => {
		writeStrategy(MACHINE_TRANSPORT);

		const result = await runTaskCommand(['strategy', 'show'], project.dir);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('the registry has no remote for this project');
		expect(result.output).toContain(
			'project remote set <project> --machine <machine uuid> --id <project id on that machine>'
		);
	});
});

describe('task strategy allow-entries', () => {
	const MACHINE = '0b9f2c1e-6a3d-4c52-9f10-7d2e8a4b5c63';
	const CONFIG_PEER = [
		'strategy:',
		'    type: remote',
		'    options:',
		'        transport:',
		'            type: machine',
		'            options:',
		'                peer: thinkcentre',
		'                project: shop',
		'',
	].join('\n');
	const ADMIN_LINE = (peer: string) =>
		`machine admin allow ${peer} --shell sh --stdin json --stdin-chars utf8-text --stdin-max 64k -- "task serve -p <p:name> --stdio"`;

	it('text with machine batch-allow absent here: state, cause, who, the admin line, the re-run, and the pipe form is NOT offered', async () => {
		batch.support = { state: 'absent' };
		writeStrategy(CONFIG_PEER);

		const result = await runTaskCommand(['strategy', 'allow-entries'], project.dir);

		expect(result.exitCode).toBe(0);
		expect(result.output).toContain(ADMIN_LINE('thinkcentre'));
		expect(result.output).toContain('ONE signed entry per peer');
		expect(result.output).toContain('machine allowed thinkcentre');
		expect(result.output).toContain('state:');
		expect(result.output).toContain('unknown here: this command contacts nothing');
		expect(result.output).toContain('needs-allow-entry or ready');
		expect(result.output).toContain('who:');
		expect(result.output).toContain('the admin of thinkcentre, on the machine that holds its admin key');
		expect(result.output).toContain('1. ' + ADMIN_LINE('thinkcentre'));
		expect(result.output).toContain('2. task strategy check');
		expect(result.output).toContain('machine batch-allow is not installed here (specified, not shipped)');
		expect(result.output).not.toContain('| machine batch-allow');
	});

	it('text with machine batch-allow installed here: the pipe line is the first command and works for this project and peer', async () => {
		batch.support = { state: 'available' };
		writeStrategy(CONFIG_PEER);

		const result = await runTaskCommand(['strategy', 'allow-entries'], project.dir);

		expect(result.output).toContain('1. task strategy allow-entries -p ' + project.name + ' --json | machine batch-allow thinkcentre --manifest -');
		expect(result.output).toContain('2. ' + ADMIN_LINE('thinkcentre'));
		expect(result.output).toContain('3. task strategy check');
		expect(result.output).toContain('machine batch-allow is installed here');
		expect(result.output).not.toContain('NOT shipped');
	});

	it('text with a machine --help that cannot be read: said with its message and fix, never taken as absent', async () => {
		batch.support = { state: 'unreadable', message: 'the machine CLI was not found', fix: 'Install the machine CLI' };
		writeStrategy(CONFIG_PEER);

		const result = await runTaskCommand(['strategy', 'allow-entries'], project.dir);

		expect(result.output).toContain('could not tell whether machine batch-allow exists: the machine CLI was not found');
		expect(result.output).toContain('fix: Install the machine CLI');
		expect(result.output).not.toContain('is not installed here');
	});

	it('--json stays strictly the manifest whatever batch-allow does: no state, cause, actor or fix key', async () => {
		batch.support = { state: 'available' };
		writeStrategy(CONFIG_PEER);

		const result = await runTaskCommand(['strategy', 'allow-entries', '--json'], project.dir);

		expect(Object.keys(JSON.parse(result.output) as object).sort()).toEqual(['entries', 'name', 'tool', 'v']);
		expect(result.output).not.toContain('batch-allow');
		expect(stderr.join('')).toBe('');
	});

	it('a project with no machine transport: state not-a-machine-project, nobody acts, nothing to run', async () => {
		const result = await runTaskCommand(['strategy', 'allow-entries'], project.dir);

		expect(result.output).toContain('state:');
		expect(result.output).toContain('not-a-machine-project');
		expect(result.output).toContain('who:       nobody');
		expect(result.output).toContain('run:       nothing to do');
	});

	it('the peer and project of the registry remote are used when the config has none', async () => {
		writeStrategy(
			['strategy:', '    type: remote', '    options:', '        transport:', '            type: machine', ''].join('\n')
		);
		await setRemote(defaultRegistryDir(process.env), project.id, { machine: MACHINE, id: 'shop-box' });

		const result = await runTaskCommand(['strategy', 'allow-entries'], project.dir);

		expect(result.exitCode).toBe(0);
		expect(result.output).toContain(ADMIN_LINE(MACHINE));
	});

	it('--json prints ONLY the strict v1 manifest: no peer, no admin command, nothing on stderr', async () => {
		writeStrategy(CONFIG_PEER);

		const result = await runTaskCommand(['strategy', 'allow-entries', '--json'], project.dir);

		expect(result.exitCode).toBe(0);
		const body = JSON.parse(result.output) as { tool: string };
		expect(body).toEqual({
			v: 1,
			name: 'task remote',
			tool: expect.stringMatching(/^task \S+$/) as unknown,
			entries: [
				{
					id: 'task-serve',
					shell: 'sh',
					text: 'task serve -p <p:name> --stdio',
					why: 'serve the remote project',
					for: 'permanent',
					stdin: { format: 'json', chars: ['utf8-text'], max: '64k' },
				},
			],
		});
		expect(result.output).not.toContain('thinkcentre');
		expect(stderr.join('')).toBe('');
	});

	it('a local strategy needs no entry: the message, exit 0; with --json the manifest is empty and the message goes to stderr', async () => {
		const text = await runTaskCommand(['strategy', 'allow-entries'], project.dir);
		const json = await runTaskCommand(['strategy', 'allow-entries', '--json'], project.dir);

		expect(text.exitCode).toBe(0);
		expect(text.output).toContain("this project's strategy needs no machine allow entry");
		expect(json.exitCode).toBe(0);
		expect((JSON.parse(json.output) as { entries: unknown[] }).entries).toEqual([]);
		expect(stderr.join('')).toContain("this project's strategy needs no machine allow entry");
	});

	it('a machine transport with no peer anywhere is the error of strategy show, with the fix (exit 1)', async () => {
		writeStrategy(
			['strategy:', '    type: remote', '    options:', '        transport:', '            type: machine', ''].join('\n')
		);

		const result = await runTaskCommand(['strategy', 'allow-entries'], project.dir);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('the registry has no remote for this project');
	});

	it('an extra argument is refused with the usage', async () => {
		const result = await runTaskCommand(['strategy', 'allow-entries', 'x'], project.dir);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('Usage: task strategy allow-entries [-p <project>] [--json]');
	});
});

describe('task plugins is gone', () => {
	it.each([[['plugins']], [['plugins', 'list']], [['plugins', 'config', 'none']], [['plugins', '--help']]])(
		'%j is an unknown command',
		async args => {
			const result = await runTaskCommand(args, project.dir);

			expect(result.exitCode).toBe(1);
			expect(result.output).toContain('Error: unknown command: plugins');
			expect(result.output).toContain('Valid commands:');
			expect(result.output).not.toMatch(/Valid commands:.*plugins/);
			expect(stderr.join('')).toBe('');
		}
	);
});
