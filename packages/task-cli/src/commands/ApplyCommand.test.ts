import { UpdateManager } from '@wadeck-app/shared-cli';
import type { CommandEnv } from '../cli/env.js';
import { readApplyClock, runApply } from './ApplyCommand.js';
import { runTaskCommand } from '../TaskIndex.js';

// Only the paths that answer before any project is touched; the rules are tested in task-service (distribute/apply).
const env = (jsonMode = false): CommandEnv => ({ command: 'apply', jsonMode, ctx: undefined as never, eventSink: undefined as never });
const entry = ['--entry', 'e1', '--at', '2026-12-25T10:00:00.000Z', '--actor', 'a', '--self', 'b', '--schema', '1'];

describe('task apply usage', () => {
	it.each([
		[[], 'missing operation'],
		[['new'], '--entry is required'],
		[['new', '--entry', 'e1', '--at', 'x', '--actor', 'a', '--self', 'b'], '--schema is required'],
		[['new', ...entry, '--bogus'], 'unknown flag: --bogus'],
		[['new', ...entry, '--actor', 'z'], '--actor given twice'],
		[['new', 'claim', ...entry], 'unexpected argument: claim'],
		[['new', ...entry.slice(0, -1), 'one'], '--schema and --minutes are whole numbers'],
	])('%j says "%s" and shows the usage', async (args, message) => {
		const result = await runApply(args, env());
		expect(result.exitCode).toBe(1);
		expect(result.output).toContain(message);
		expect(result.output).toContain('Usage: task apply');
	});

	it('reads --at as an exact ISO instant and refuses anything else loudly', () => {
		expect(readApplyClock(['new', '--at', '2026-12-25T10:00:00.000Z'])).toBe('2026-12-25T10:00:00.000Z');
		expect(readApplyClock(['new'])).toBeUndefined();
		expect(() => readApplyClock(['new', '--at', '2026-12-25'])).toThrow(/--at is not an ISO instant/);
	});
});

describe('task distribute apply (the alias entry)', () => {
	it('refuses loudly outside a machine distribute entry, naming the variable and the fix', async () => {
		const saved = process.env.MACHINE_LOG_AT;
		delete process.env.MACHINE_LOG_AT;
		try {
			const result = await runTaskCommand(['distribute', 'apply', 'new', '-p', 'x', '--schema', '1', '--stdin'], process.cwd());
			expect(result.exitCode).toBe(1);
			expect(result.output).toContain('MACHINE_LOG_AT is not set');
			expect(result.output).toContain('machine distribute');
		} finally {
			if (saved !== undefined) process.env.MACHINE_LOG_AT = saved;
		}
	});
});

describe('NET-6: the applier path stays short', () => {
	it('does not read or clear the update notice, unlike an ordinary command', async () => {
		const read = vi.spyOn(UpdateManager.prototype, 'readAndClearState').mockReturnValue(null);
		try {
			await runTaskCommand(['apply'], process.cwd());
			expect(read).not.toHaveBeenCalled();
			await runTaskCommand(['status', 'list'], process.cwd());
			expect(read).toHaveBeenCalledTimes(1);
		} finally {
			read.mockRestore();
		}
	});
});
