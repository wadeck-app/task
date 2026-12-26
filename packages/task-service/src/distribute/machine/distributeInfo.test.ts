import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { checkDistribute, describeAlias, describeAllowSet, globalBinOf } from './distributeInfo.js';
import { machineApplyOptions, toMachineExitCode } from './machineLogEnv.js';

describe('distribute info', () => {
	let dir: string;
	let bin: string;
	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-distribute-info-'));
		fs.mkdirSync(path.join(dir, 'bin'));
		bin = path.join(dir, 'bin', 'task.js');
		fs.writeFileSync(bin, '// shim');
	});
	afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

	it('finds the global bin beside the bundle', () => {
		expect(globalBinOf(path.join(dir, 'task.cjs'))).toBe(bin);
	});

	it('builds the alias text from node, the global bin and distribute apply', () => {
		const alias = describeAlias({ nodePath: '/usr/bin/node', binPath: bin });
		expect(alias.text).toBe(`/usr/bin/node ${bin.replace(/\\/g, '/')} distribute apply`);
		expect(alias.problems.filter(problem => !problem.includes('typed alias cannot hold'))).toEqual([]);
	});

	it('refuses a path with a space or a tilde, naming the fix', () => {
		const alias = describeAlias({ nodePath: ['', 'Program Files', 'nodejs', 'node.exe'].join('\\'), binPath: '/g/bin/task.js' });
		expect(alias.problems.some(problem => problem.includes('Fix:') && problem.includes('node'))).toBe(true);
		expect(describeAlias({ nodePath: '/opt/PROGRA~1/nodejs/node.exe', binPath: '/g/bin/task.js' }).problems.join('\n')).toContain('typed alias cannot hold');
	});

	it('names the fix when the bin does not exist (not the global install)', () => {
		const alias = describeAlias({ nodePath: '/usr/bin/node', binPath: path.join(dir, 'nope', 'task.js') });
		expect(alias.problems.join('\n')).toContain('not the global install');
	});

	it('prints one template per operation, the same for every node', () => {
		const set = describeAllowSet('/usr/bin/node /g/bin/task.js distribute apply');
		expect(set.entries.map(entry => entry.id)).toEqual(['task-new', 'task-claim', 'task-result']);
		// The schema is a literal word (a new schema is a new, signed entry); the shape was checked with machine batch-allow --check.
		expect(set.entries[0]!.text).toBe('<@task> new -p <p:name> --schema 1 --stdin');
		expect(set.aliases).toEqual([{ name: 'task', text: '/usr/bin/node /g/bin/task.js distribute apply' }]);
	});

	it('check tells to sign again when the signed alias is not this install', () => {
		const text = describeAlias({ nodePath: '/usr/bin/node', binPath: bin }).text;
		const same = checkDistribute({ nodePath: '/usr/bin/node', binPath: bin, signed: text });
		expect(same.signedMatches).toBe(true);
		const moved = checkDistribute({ nodePath: '/usr/bin/node', binPath: bin, signed: '/usr/bin/node /old/bin/task.js distribute apply' });
		expect(moved.signedMatches).toBe(false);
		expect(moved.problems.join('\n')).toContain('sign the new text');
	});
});

describe('machine adapter helpers', () => {
	it('maps the context onto the generic entry options', () => {
		expect(
			machineApplyOptions({ MACHINE_LOG_AT: '1766656800', MACHINE_LOG_PROPOSAL_ID: 'p1', MACHINE_LOG_PROPOSER: 'a', MACHINE_LOG_SELF: 'b' })
		).toEqual(['--entry', 'p1', '--at', '2025-12-25T10:00:00.000Z', '--actor', 'a', '--self', 'b']);
	});

	it('maps task exit codes to machine ones (refused 10, unsupported 75, the rest unchanged)', () => {
		expect([0, 1, 3, 4, 2].map(toMachineExitCode)).toEqual([0, 1, 10, 75, 2]);
	});
});
