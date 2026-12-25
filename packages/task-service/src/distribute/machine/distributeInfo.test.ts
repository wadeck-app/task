import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ADAPTER_SOURCE, stageAdapter } from './adapterScript.js';
import { checkDistribute, describeAlias, describeAllowSet } from './distributeInfo.js';

describe('distribute info', () => {
	let dir: string;
	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-cli-apply-adapter-'));
	});
	afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

	it('builds the alias text from node, the staged adapter and apply', () => {
		const alias = describeAlias({ configDir: '/home/me/.config/task', nodePath: '/usr/bin/node' });
		expect(alias.text).toBe('/usr/bin/node /home/me/.config/task/apply/task-apply.cjs apply');
		expect(alias.problems).toEqual([]);
	});

	it('refuses a path with a space or a tilde, naming the fix', () => {
		const alias = describeAlias({ configDir: '/cfg', nodePath: ['', 'Program Files', 'nodejs', 'node.exe'].join('\\') });
		expect(alias.problems).toHaveLength(1);
		expect(alias.problems[0]).toContain('Fix:');
		expect(describeAlias({ configDir: '/cfg', nodePath: '/opt/PROGRA~1/nodejs/node.exe' }).problems).toHaveLength(1);
	});

	it('prints one template per operation, the same for every node', () => {
		const set = describeAllowSet();
		expect(set.entries.map(entry => entry.id)).toEqual(['task-new', 'task-claim']);
		expect(set.entries[0]!.text).toBe('<@task> new -p <p:name> --schema <s:number> --stdin');
		expect(set.schema).toBe(1);
	});

	it('check says missing, outdated, then current', () => {
		const input = { configDir: dir, nodePath: '/usr/bin/node' };
		expect(checkDistribute(input).adapter.state).toBe('missing');
		fs.mkdirSync(path.join(dir, 'apply'));
		fs.writeFileSync(path.join(dir, 'apply', 'task-apply.cjs'), '// old');
		expect(checkDistribute(input).adapter.state).toBe('outdated');
		stageAdapter(dir);
		expect(fs.readFileSync(path.join(dir, 'apply', 'task-apply.cjs'), 'utf8')).toBe(ADAPTER_SOURCE);
		const ready = checkDistribute(input);
		expect(ready.adapter.state).toBe('current');
		expect(ready.problems.filter(problem => problem.includes('adapter'))).toEqual([]);
	});
});
