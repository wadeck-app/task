import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
	defineActorAfterUpdate,
	defineTaskActor,
	findMachine,
	type ActorDefinitionDeps,
	type ActorDefinitionResult,
	type MachineRun,
} from './actorDefinition.js';

// The real `machine` is never run here: `run` is a fake, and `findMachine` only looks into temp folders.
let root: string;
let bundleDir: string;
let binDir: string;
let calls: string[][];
let logged: { level: string; message: string }[];

const NODE = path.join(os.tmpdir(), 'node');
const ok = (value: unknown): MachineRun => ({ code: 0, stdout: JSON.stringify(value), stderr: '' });
const actorPath = (): string => path.join(bundleDir, 'task-actor.cjs');

beforeEach(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-actor-'));
	bundleDir = path.join(root, 'node_modules', '@wadeck-app', 'task-cli');
	binDir = path.join(root, 'bin');
	fs.mkdirSync(bundleDir, { recursive: true });
	fs.mkdirSync(binDir);
	fs.writeFileSync(actorPath(), '');
	fs.writeFileSync(path.join(binDir, 'machine'), '');
	calls = [];
	logged = [];
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function deps(answers: MachineRun[], over: Partial<ActorDefinitionDeps> = {}): ActorDefinitionDeps {
	return {
		env: { PATH: binDir },
		platform: 'linux',
		execPath: NODE,
		version: '2026.12.30-400-0123abcd',
		bundlePath: path.join(bundleDir, 'task.cjs'),
		run: (program, args) => {
			calls.push([program, ...args]);
			const answer = answers.shift();
			if (answer === undefined) throw new Error('unexpected machine call');
			return Promise.resolve(answer);
		},
		log: (level, message) => logged.push({ level, message }),
		...over,
	};
}
const verbs = (): string[] => calls.map(c => c[c.indexOf('actor') + 1]!);

describe('defineTaskActor', () => {
	it('defines the actor when there is none, with node and the actor bundle as separate words', async () => {
		const result = await defineTaskActor(deps([ok({ actors: [] }), ok({ actors: [] })]));
		expect(result.status).toBe('defined');
		expect(calls[1]!.slice(-6)).toEqual(['actor', 'set', 'task', '--', NODE, actorPath()]);
		expect(logged.map(l => l.level)).toEqual(['info']);
	});

	it('writes nothing when the definition is already equal', async () => {
		const result = await defineTaskActor(deps([ok({ actors: [{ name: 'task', command: [NODE, actorPath()] }] })]));
		expect(result.status).toBe('unchanged');
		expect(verbs()).toEqual(['list']);
	});

	it('redefines a task actor that runs another task-actor.cjs', async () => {
		const old = { name: 'task', command: ['/old/node', '/old/task-actor.cjs'] };
		const result = await defineTaskActor(deps([ok({ actors: [old] }), ok({ actors: [] })]));
		expect(result.status).toBe('redefined');
		expect(verbs()).toEqual(['list', 'set']);
	});

	it.each([
		[['/usr/bin/my-program']],
		[['/usr/bin/env', 'XDG_CONFIG_HOME=/x', '/usr/bin/node', '/old/task-actor.cjs']],
	])('never overwrites the foreign program %j: warns with the command', async command => {
		const result = await defineTaskActor(deps([ok({ actors: [{ name: 'task', command }] })]));
		expect(result.status).toBe('foreign');
		expect(result.fix).toContain(`machine actor set task -- "${NODE}" "${actorPath()}"`);
		expect(verbs()).toEqual(['list']);
		expect(logged[0]!.level).toBe('warn');
	});

	it('does nothing, without warning, when machine is not installed', async () => {
		const result = await defineTaskActor(deps([], { env: { PATH: path.join(root, 'nowhere') } }));
		expect(result.status).toBe('not-installed');
		expect(logged.map(l => l.level)).toEqual(['info']);
	});

	it.each(['[error] unknown command "actor".', '[error] unknown actor operation "set": remove or list.'])(
		'says machine is too old on: %s',
		async stderr => {
			const result = await defineTaskActor(deps([{ code: 2, stdout: '', stderr }]));
			expect(result.status).toBe('too-old');
			expect(result.fix).toContain('machine cli update');
			expect(logged[0]!.level).toBe('warn');
		}
	);

	it.each([
		[{ code: 1, stdout: '', stderr: 'actors.json cannot be used' }, 'actors.json cannot be used'],
		[{ code: 0, stdout: 'not json', stderr: '' }, 'not the expected JSON'],
		[{ code: null, stdout: '', stderr: 'timed out after 5000 ms' }, 'timed out'],
	])('reports a failing machine (%j) with a fix, without writing', async (answer, text) => {
		const result = await defineTaskActor(deps([answer]));
		expect(result.status).toBe('failed');
		expect(result.message).toContain(text);
		expect(result.fix).toContain('machine actor set task');
		expect(verbs()).toEqual(['list']);
	});

	it('never throws', async () => {
		const result = await defineTaskActor(deps([], { run: () => Promise.reject(new Error('boom')) }));
		expect(result).toMatchObject({ status: 'failed' });
		expect(result.message).toContain('boom');
	});

	it.each([
		['a non-CalVer version', { version: '0.0.0-local' }],
		['a source checkout', { bundlePath: path.join(os.tmpdir(), 'repo', 'dist-bundle', 'task.cjs') }],
	])('never runs machine for %s', async (_name, over) => {
		expect((await defineTaskActor(deps([], over))).status).toBe('skipped-dev-build');
		expect(calls).toEqual([]);
	});

	it('TASK_ACTOR_SETUP=off runs nothing', async () => {
		const result = await defineTaskActor(deps([], { env: { PATH: binDir, TASK_ACTOR_SETUP: 'off' } }));
		expect(result.status).toBe('switched-off');
		expect(calls).toEqual([]);
	});
});

describe('findMachine', () => {
	const script = (dir: string): string =>
		path.join(dir, 'node_modules', '@wadeck-app', 'machine-cli', 'bin', 'machine.js');

	it('on Windows runs the script behind machine.cmd with node, no shell', () => {
		fs.writeFileSync(path.join(binDir, 'machine.cmd'), '');
		fs.mkdirSync(path.dirname(script(binDir)), { recursive: true });
		fs.writeFileSync(script(binDir), '');
		expect(findMachine({ Path: binDir }, 'win32', NODE)).toEqual({ program: NODE, args: [script(binDir)] });
	});

	it('looks next to node too: a remote run may have a scrubbed PATH', () => {
		expect(findMachine({ PATH: '' }, 'linux', path.join(binDir, 'node'))).toBeDefined();
	});

	it('runs a node script with this node, another program as it is', () => {
		const file = path.join(binDir, 'machine');
		expect(findMachine({ PATH: binDir }, 'linux', NODE)).toEqual({ program: file, args: [] });
		fs.writeFileSync(file, '#!/usr/bin/env node\n');
		expect(findMachine({ PATH: binDir }, 'linux', NODE)).toEqual({ program: NODE, args: [fs.realpathSync(file)] });
	});
});

describe('defineActorAfterUpdate', () => {
	const failing = (): Promise<ActorDefinitionResult> =>
		Promise.resolve({ status: 'failed', message: 'broken.', fix: 'do this' });

	it('does nothing outside an update', async () => {
		const define = vi.fn(failing);
		await defineActorAfterUpdate({}, define);
		expect(define).not.toHaveBeenCalled();
	});

	it('after an update, puts a failure and its fix on stderr', async () => {
		const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
		await defineActorAfterUpdate({ UPDATER_SELF_CHECK_CMD: 'x' }, failing);
		expect(stderr).toHaveBeenCalledWith('actor task: broken. Fix: do this\n');
	});
});
