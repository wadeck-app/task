import type { CommandEnv } from '../cli/env.js';
import { runAssign, runResults } from './DistributeCommands.js';

// Only the paths that answer before any project or network is touched: the usage errors name the missing piece and the usage line.
const env = (jsonMode = false): CommandEnv => ({ command: 'assign', jsonMode, ctx: undefined as never, eventSink: undefined as never });

describe('task assign / task results usage', () => {
	it.each([
		[['abc'], '--to is required'],
		[['abc', '--to', 'mac'], '--flow is required'],
		[['abc', '--to', 'mac', '--flow', 'f'], '--project is required'],
		[['--to', 'mac', '--flow', 'f', '--project', 'p'], 'missing task id'],
		[['abc', '--to'], '--to needs a value'],
		[['abc', '--to', 'a', '--to', 'b'], '--to given twice'],
		[['abc', '--bogus'], 'unknown flag: --bogus'],
		[['abc', 'def'], 'unexpected argument: def'],
	])('assign %j says "%s" and shows the usage', async (args, message) => {
		const result = await runAssign(args, env());
		expect(result.exitCode).toBe(1);
		expect(result.output).toContain(message);
		expect(result.output).toContain('Usage: task assign');
	});

	it('results refuses an unknown flag with the usage, as JSON when asked', async () => {
		const result = await runResults(['--nope'], env(true));
		expect(result.exitCode).toBe(1);
		expect(JSON.parse(result.output)).toMatchObject({ error: 'unknown flag: --nope', hint: expect.stringContaining('Usage: task results') });
	});

	it('an unknown TASK_TRANSPORT is a loud error with the valid values', async () => {
		process.env['TASK_TRANSPORT'] = 'carrier-pigeon';
		try {
			const result = await runResults([], env());
			expect(result.exitCode).toBe(1);
			expect(result.output).toContain('Unknown task transport "carrier-pigeon"');
			expect(result.output).toContain('machine, ssh, distribute');
		} finally {
			delete process.env['TASK_TRANSPORT'];
		}
	});
});
