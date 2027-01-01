import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ownConfigFile, renderGithubTokenGuide } from '@wadeck-app/task-service';

import { runTaskCommand } from '../../TaskIndex.js';
import { type RegisteredTestProject, registerTestProject } from '../../tests/testHelpers.js';

let tmpDir: string;
let project: RegisteredTestProject;
let stderr: string[];

beforeEach(async () => {
	tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-storage-cmd-'));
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

/** Adds a storage section to the own config layer of the project. */
function writeStorage(yml: string): void {
	const file = ownConfigFile(project.storage);
	fs.appendFileSync(file, `\n${yml}`);
}

describe('the old names', () => {
	it.each([['show'], ['check'], ['help', 'github']])('task strategy %s names the new command', async (...sub) => {
		const result = await runTaskCommand(['strategy', ...sub], project.dir);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('task strategy was renamed task storage');
		expect(result.output).toContain(`task storage ${sub.join(' ')}`);
	});

	it('a config with "strategy:" still works and warns on stderr, naming the file', async () => {
		writeStorage('strategy:\n  type: local\n');

		const result = await runTaskCommand(['storage', 'show'], project.dir);

		expect(result.exitCode).toBe(0);
		expect(stderr.join('')).toContain(`warning: "strategy:" is deprecated. Fix: rename it to "storage:" (keep its content) in ${ownConfigFile(project.storage)}`);
	});
});

describe('task storage help <topic>', () => {
	async function outsideRun(args: string[]): Promise<{ exitCode: number; output: string }> {
		const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'task-storage-cmd-'));
		try {
			return await runTaskCommand(args, outside);
		} finally {
			fs.rmSync(outside, { recursive: true, force: true });
		}
	}

	it('help github prints the token guide and needs no project', async () => {
		const result = await outsideRun(['storage', 'help', 'github']);

		expect(result.exitCode).toBe(0);
		expect(result.output).toBe(renderGithubTokenGuide());
		expect(result.output).toContain('1. Create the token');
		expect(result.output).toContain('4. When the token is refused');
	});

	it('help without a topic lists the topics, exit 0', async () => {
		const result = await outsideRun(['storage', 'help']);

		expect(result.exitCode).toBe(0);
		expect(result.output).toContain('task storage help github');
	});

	it('an unknown topic is an error listing the valid ones', async () => {
		const result = await outsideRun(['storage', 'help', 'gitlab']);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('unknown help topic: gitlab');
		expect(result.output).toContain('Valid topics: github');
	});

	it('an unknown topic with --json is {error, hint}', async () => {
		const result = await outsideRun(['storage', 'help', 'nope', '--json']);

		expect(result.exitCode).toBe(1);
		expect(JSON.parse(result.output)).toEqual({
			error: 'unknown help topic: nope',
			hint: expect.stringContaining('Valid topics: github'),
		});
	});

	it('an extra argument after the topic is refused', async () => {
		const result = await outsideRun(['storage', 'help', 'github', 'more']);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('unexpected argument: more');
	});

	it('task storage --help points to the guide and to the other token sections', async () => {
		const result = await outsideRun(['storage', '--help']);

		expect(result.output).toContain('task storage help github');
	});
});

describe('task storage: help and arguments', () => {
	it.each([[['storage']], [['storage', '--help']]])('%j prints the help and needs no project', async args => {
		const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'task-storage-cmd-'));
		try {
			const result = await runTaskCommand(args, outside);

			expect(result.exitCode).toBe(0);
			expect(result.output).toContain('task storage show [-p <project>] [--json]');
			expect(result.output).toContain('task storage check [-p <project>] [--json]');
		} finally {
			fs.rmSync(outside, { recursive: true, force: true });
		}
	});

	it('an unknown subcommand is an error naming the valid ones, before any project is looked up', async () => {
		const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'task-storage-cmd-'));
		try {
			const result = await runTaskCommand(['storage', 'set', 'github'], outside);

			expect(result.exitCode).toBe(1);
			expect(result.output).toBe('Error: unknown task storage subcommand: set\nValid subcommands: show, check');
		} finally {
			fs.rmSync(outside, { recursive: true, force: true });
		}
	});

	it('an extra argument is refused with the usage', async () => {
		const result = await runTaskCommand(['storage', 'show', 'github'], project.dir);

		expect(result.exitCode).toBe(1);
		expect(result.output).toBe(
			'Error: unexpected argument: github\nUsage: task storage show [-p <project>] [--json]'
		);
	});

	it('a folder in no registered project is the usual error, with the fix', async () => {
		const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'task-storage-cmd-'));
		try {
			const result = await runTaskCommand(['storage', 'check'], outside);

			expect(result.exitCode).toBe(1);
			expect(result.output).toContain('no project in scope');
			expect(result.output).toContain('project add');
		} finally {
			fs.rmSync(outside, { recursive: true, force: true });
		}
	});

	it('-p selects the project from anywhere', async () => {
		const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'task-storage-cmd-'));
		try {
			const result = await runTaskCommand(['storage', 'show', '-p', project.name, '--json'], outside);

			expect(result.exitCode).toBe(0);
			expect((JSON.parse(result.output) as { project: { id: string } }).project.id).toBe(project.id);
		} finally {
			fs.rmSync(outside, { recursive: true, force: true });
		}
	});
});

describe('task storage show', () => {
	it('a project without a storage section: local by default, nothing warned', async () => {
		const result = await runTaskCommand(['storage', 'show'], project.dir);

		expect(result.exitCode).toBe(0);
		expect(result.output).toContain(`Project:   ${project.name} (${project.id})`);
		expect(result.output).toContain(
			'Storage:   local (plugins.local.default), default: the config has no storage section'
		);
		expect(result.output).toContain('Fidelity:  strict');
		expect(result.output).toContain(`Data:      ${project.storage.dataDir}`);
		expect(result.output).toContain('Fills:     none');
		expect(result.output).toContain('Tokens:    none');
		expect(result.output).toMatch(/hierarchy\s+native\s+unlimited/);
		expect(result.output).toMatch(/linkTypes\s+native\s+blockedBy, duplicateOf, causedBy/);
		expect(stderr.join('')).toBe('');
	});

	it('a declared local storage says it is configured', async () => {
		writeStorage('storage:\n    type: local\n    fidelity: degrade\n');

		const result = await runTaskCommand(['storage', 'show'], project.dir);

		expect(result.output).toContain('Storage:   local (plugins.local.default), configured in');
		expect(result.output).toContain('Fidelity:  degrade');
	});

	it('--json is the report: storage, fidelity, fills, capabilities', async () => {
		const result = await runTaskCommand(['storage', 'show', '--json'], project.dir);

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
		expect((report['capabilities'] as unknown[]).length).toBe(21);
	});

	it('creates nothing in the data folder', async () => {
		await runTaskCommand(['storage', 'show'], project.dir);

		expect(fs.existsSync(project.storage.dataDir)).toBe(false);
	});

	it('type: gitlab without its options fails loudly with the file and the key, exit 1, and the fix', async () => {
		writeStorage('storage:\n    type: gitlab\n');

		const result = await runTaskCommand(['storage', 'show'], project.dir);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain(
			`Error: ${ownConfigFile(project.storage)}: storage.options.project: required (the path group/project, group/subgroup/project, or the numeric id)`
		);
		expect(result.output).toContain('Options of plugins.gitlab.default: project, baseUrl, tokenEnv');
	});

	it('--json error is {error, hint}', async () => {
		writeStorage('storage:\n    type: gitlab\n');

		const result = await runTaskCommand(['storage', 'show', '--json'], project.dir);

		expect(result.exitCode).toBe(1);
		const body = JSON.parse(result.output) as { error: string; hint: string };
		expect(body.error).toContain('storage.options.project: required');
		expect(body.hint).toContain('Options of plugins.gitlab.default');
	});
});

describe('task storage check', () => {
	it('a project without a storage section passes: exit 0, every line ok', async () => {
		const result = await runTaskCommand(['storage', 'check'], project.dir);

		expect(result.exitCode).toBe(0);
		expect(result.output).toContain(`Storage check for ${project.name} (${project.id})`);
		expect(result.output).toMatch(/config\s+ok\s+.*no storage section, local by default/);
		expect(result.output).toMatch(/storage\s+ok\s+local \(plugins\.local\.default\), fidelity strict/);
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

		const result = await runTaskCommand(['storage', 'check'], project.dir);

		expect(result.output).toMatch(/tasks\s+ok\s+2 tasks \(backlog 2\)/);
	});

	it('--json is the check: ok, errors, warnings, lines, report', async () => {
		const result = await runTaskCommand(['storage', 'check', '--json'], project.dir);

		const body = JSON.parse(result.output) as {
			ok: boolean;
			errors: number;
			warnings: number;
			lines: Array<{ name: string }>;
		};
		expect(result.exitCode).toBe(0);
		expect(body).toMatchObject({ ok: true, errors: 0, warnings: 0 });
		expect(body.lines.map(line => line.name)).toEqual(['config', 'storage', 'data', 'writable', 'tasks']);
	});

	it('a broken config is exit 1 with the error as a line and its fix, nothing else checked', async () => {
		writeStorage('storage:\n    type: gitlab\n');

		const result = await runTaskCommand(['storage', 'check'], project.dir);

		expect(result.exitCode).toBe(1);
		expect(result.output).toMatch(/config\s+error\s+.*storage\.options\.project: required/);
		expect(result.output).toContain('fix: Options of plugins.gitlab.default');
		expect(result.output).toContain('Result: FAILED (1 error, 0 warnings)');
		expect(result.output).not.toMatch(/tasks\s+ok/);
	});

	it('a literal credential is exit 1 with the tokenEnv fix', async () => {
		writeStorage('storage:\n    options:\n        token: abc\n');

		const result = await runTaskCommand(['storage', 'check'], project.dir);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('storage.options.token: a credential must not be written in the config file');
		expect(result.output).toContain('tokenEnv: <VARIABLE_NAME>');
	});

	it('--json on a failure keeps the structure and the exit code', async () => {
		writeStorage('storage:\n    type: gitlab\n');

		const result = await runTaskCommand(['storage', 'check', '--json'], project.dir);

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

describe('the removed task serve fails loudly, with the fix', () => {
	const FIX = '`task serve` was removed; use the storage directly (local, github, gitlab).';

	it.each([[['serve']], [['serve', '--help']], [['serve', '--stdio']], [['serve', '-p', 'shop', '--port', '0']]])(
		'task %j is a dedicated error (exit 1), not "unknown command"',
		async args => {
			const result = await runTaskCommand(args, project.dir);

			expect(result.exitCode).toBe(1);
			expect(result.output).toContain('task serve was removed');
			expect(result.output).toContain(FIX);
			expect(result.output).not.toContain('unknown command');
		}
	);

	it('task serve --json is the JSON error with the hint', async () => {
		const result = await runTaskCommand(['serve', '--json'], project.dir);

		expect(result.exitCode).toBe(1);
		expect(JSON.parse(result.output)).toEqual({ error: 'task serve was removed', hint: FIX });
	});

	it.each(['assign', 'results', 'distribute', 'apply'])(
		'task %s says it was removed and what to use',
		async command => {
			const result = await runTaskCommand([command, '--json'], project.dir);

			expect(result.exitCode).toBe(1);
			expect(JSON.parse(result.output)).toEqual({
				error: `task ${command} was removed`,
				hint: expect.stringContaining('task set-assignee'),
			});
			expect(result.output).toContain('task comment');
		}
	);

	it('task storage allow-entries is an unknown subcommand', async () => {
		const result = await runTaskCommand(['storage', 'allow-entries'], project.dir);

		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('unknown task storage subcommand: allow-entries');
	});

	it('a project whose config.yml says storage type remote fails at open, naming the file, the key and the fix', async () => {
		writeStorage(
			'storage:\n    type: remote\n    options:\n        transport:\n            type: plain-http\n            options:\n                url: http://127.0.0.1:7788\n                tokenEnv: X_TOKEN\n'
		);

		for (const args of [['list'], ['storage', 'show'], ['storage', 'check']]) {
			const result = await runTaskCommand(args, project.dir);

			expect(result.exitCode, args.join(' ')).toBe(1);
			expect(result.output, args.join(' ')).toContain(ownConfigFile(project.storage));
			expect(result.output, args.join(' ')).toContain('storage.options.peer');
			expect(result.output, args.join(' ')).toContain('storage: { type: remote, options: { peer:');
		}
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
