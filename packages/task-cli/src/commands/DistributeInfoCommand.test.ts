import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runDistributeInfo } from './DistributeInfoCommand.js';

describe('task distribute aliases --node --bin', () => {
	let dir: string;
	let bin: string;
	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-cli-apply-adapter-'));
		fs.mkdirSync(path.join(dir, 'bin'));
		bin = path.join(dir, 'bin', 'task.js').replace(/\\/g, '/');
		fs.writeFileSync(bin, '// shim');
	});
	afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

	it('prints the given node and bin (the stable link) instead of the running ones', () => {
		const result = runDistributeInfo(['aliases', '--node', '/stable/node', '--bin', bin], false, '/running/node', '/running/task.cjs');
		expect(result.output).toBe(`/stable/node ${bin} distribute apply`);
		expect(result.exitCode).toBe(0);
	});

	it('defaults to the running node and the bin beside the bundle', () => {
		const result = runDistributeInfo(['aliases'], false, '/running/node', path.join(dir, 'task.cjs'));
		expect(result.output).toBe(`/running/node ${bin} distribute apply`);
	});

	it('names the fix when the given bin does not exist', () => {
		const result = runDistributeInfo(['aliases', '--bin', '/nope/bin/task.js'], false, '/n', '/running/task.cjs');
		expect(result.exitCode).toBe(1);
		expect(result.output).toContain('not the global install');
	});

	it.each([
		[['aliases', '--bin'], '--bin needs a value'],
		[['aliases', '--node', 'a', '--node', 'b'], '--node given twice'],
		[['aliases', '--signed', 'x'], 'unexpected argument: --signed'],
	])('%j says "%s"', (args, message) => {
		const result = runDistributeInfo(args, false, '/n', '/running/task.cjs');
		expect(result.exitCode).toBe(1);
		expect(result.output).toContain(message);
	});
});
