import { describe, expect, it } from 'vitest';

import {
	MAX_PARENT_HOPS,
	findAgentSessionPid,
	findAncestor,
	normalizeProcessName,
	osProcessReader,
	parseLinuxStat,
	parsePsLine,
	parseWindowsTable,
} from './parentProcess';
import type { ProcessInfo, ProcessReader } from './parentProcess';

const tableReader =
	(rows: Record<number, ProcessInfo>): ProcessReader =>
	pid =>
		rows[pid];

// node (10) <- bash (20) <- bash (30) <- claude.exe (40) <- powershell (50) <- nothing
const WINDOWS_LIKE: Record<number, ProcessInfo> = {
	10: { ppid: 20, name: 'node.exe' },
	20: { ppid: 30, name: 'bash.exe' },
	30: { ppid: 40, name: 'bash.exe' },
	40: { ppid: 50, name: 'claude.exe' },
	50: { ppid: 0, name: 'powershell.exe' },
};

describe('normalizeProcessName', () => {
	it.each([
		['claude.exe', 'claude'],
		['Claude.EXE', 'claude'],
		[['drive', 'users', 'x', 'claude.exe'].join('\\'), 'claude'],
		['/usr/local/bin/claude', 'claude'],
		['claude', 'claude'],
		['claude-code', 'claude-code'],
	])('%s -> %s', (name, expected) => expect(normalizeProcessName(name)).toBe(expected));
});

describe('findAncestor', () => {
	it('finds the nearest ancestor with the name and says the chain it read', () => {
		const walk = findAncestor(10, 'claude', tableReader(WINDOWS_LIKE));

		expect(walk).toEqual({ ok: true, pid: 40, chain: ['20 bash.exe', '30 bash.exe', '40 claude.exe'] });
	});

	it('takes the NEAREST one when several ancestors match', () => {
		const rows = { ...WINDOWS_LIKE, 50: { ppid: 60, name: 'claude' }, 60: { ppid: 0, name: 'init' } };

		expect(findAncestor(10, 'claude', tableReader(rows))).toMatchObject({ ok: true, pid: 40 });
	});

	it('never answers with the start process itself, even when it is named claude', () => {
		const rows = { 10: { ppid: 20, name: 'claude.exe' }, 20: { ppid: 0, name: 'bash' } };

		expect(findAncestor(10, 'claude', tableReader(rows))).toMatchObject({ ok: false });
	});

	it('is an error naming the chain when there is no such ancestor', () => {
		const rows = { 10: { ppid: 20, name: 'node' }, 20: { ppid: 30, name: 'bash' }, 30: { ppid: 0, name: 'init' } };

		const walk = findAncestor(10, 'claude', tableReader(rows));

		expect(walk).toEqual({
			ok: false,
			reason: 'the chain ends without a process named claude',
			chain: ['20 bash', '30 init'],
		});
	});

	it('refuses a chain that loops', () => {
		const rows = { 10: { ppid: 20, name: 'node' }, 20: { ppid: 30, name: 'a' }, 30: { ppid: 20, name: 'b' } };

		const walk = findAncestor(10, 'claude', tableReader(rows));

		expect(walk).toMatchObject({ ok: false, reason: 'the chain loops back to process 20' });
	});

	it(`stops after ${MAX_PARENT_HOPS} hops`, () => {
		const rows: Record<number, ProcessInfo> = {};
		for (let pid = 1; pid <= 100; pid++) rows[pid] = { ppid: pid + 1, name: pid === 90 ? 'claude' : 'x' };

		const walk = findAncestor(1, 'claude', tableReader(rows));

		expect(walk).toMatchObject({ ok: false, reason: `no process named claude within ${MAX_PARENT_HOPS} parents` });
		expect(walk.chain).toHaveLength(MAX_PARENT_HOPS);
	});

	it('an unreadable parent is an error saying which one, never a skip', () => {
		const rows = { 10: { ppid: 20, name: 'node' }, 20: { ppid: 30, name: 'bash' } };

		const walk = findAncestor(10, 'claude', tableReader(rows));

		expect(walk).toEqual({
			ok: false,
			reason: 'the parent process 30 cannot be read',
			chain: ['20 bash', '30 (unreadable)'],
		});
	});

	it('an unreadable start process is an error too', () => {
		expect(findAncestor(10, 'claude', tableReader({}))).toMatchObject({
			ok: false,
			reason: 'the process 10 of this command cannot be read',
		});
	});
});

describe('findAgentSessionPid', () => {
	it('is the pid of the agent session', () => {
		expect(findAgentSessionPid({ pid: 10, read: tableReader(WINDOWS_LIKE), env: {} })).toBe(40);
	});

	// A launcher that exited (MSYS `exec`) leaves a dead parent pid: the walk breaks, CLAUDE_PID of the session still works.
	const BROKEN_CHAIN: Record<number, ProcessInfo> = {
		10: { ppid: 20, name: 'node.exe' },
		20: { ppid: 25, name: 'sh.exe' },
		40: { ppid: 50, name: 'claude.exe' },
	};

	it('uses CLAUDE_PID when that process exists and is named claude, even when the parent chain is broken', () => {
		expect(findAgentSessionPid({ pid: 10, read: tableReader(BROKEN_CHAIN), env: { CLAUDE_PID: '40' } })).toBe(40);
	});

	it.each([
		['a process that is not claude', '20'],
		['a pid that does not exist', '999'],
		['text', 'abc'],
		['zero', '0'],
		['a negative number', '-4'],
		['empty', ''],
	])(
		'does not trust CLAUDE_PID when it is %s: the walk decides, and fails loudly on a broken chain',
		(_label, value) => {
			const text = findAgentSessionPid({ pid: 10, read: tableReader(BROKEN_CHAIN), env: { CLAUDE_PID: value } });

			expect(text).toEqual(expect.stringContaining('--holder-pid auto found no agent session'));
		}
	);

	it('a wrong CLAUDE_PID falls back to the walk when the chain is fine', () => {
		expect(findAgentSessionPid({ pid: 10, read: tableReader(WINDOWS_LIKE), env: { CLAUDE_PID: '20' } })).toBe(40);
	});

	it('is an error text with the chain read and the fix, not a pid, when there is none', () => {
		const rows = { 10: { ppid: 20, name: 'node' }, 20: { ppid: 0, name: 'bash' } };

		const text = findAgentSessionPid({ pid: 10, read: tableReader(rows), env: {} });

		expect(text).toEqual(expect.stringContaining('--holder-pid auto found no agent session'));
		expect(text).toEqual(expect.stringContaining('read: 20 bash'));
		expect(text).toEqual(expect.stringContaining('--holder-pid <pid>'));
	});

	it('says "nothing" when not even the first process could be read', () => {
		expect(findAgentSessionPid({ pid: 10, read: tableReader({}), env: {} })).toEqual(
			expect.stringContaining('read: nothing')
		);
	});
});

describe('the formats of each OS', () => {
	it('Linux: /proc/<pid>/stat with spaces and parentheses in comm', () => {
		expect(parseLinuxStat('4242 (claude) S 4000 4242 4000 0 -1 4194560')).toEqual({ ppid: 4000, name: 'claude' });
		expect(parseLinuxStat('77 (my (odd) name) R 12 77 12 0 -1')).toEqual({ ppid: 12, name: 'my (odd) name' });
		expect(parseLinuxStat('garbage')).toBeUndefined();
		expect(parseLinuxStat('1 (init) S x')).toBeUndefined();
	});

	it('macOS: ps -o ppid=,comm= (a path, possibly with spaces)', () => {
		expect(parsePsLine('  4000 /usr/local/bin/claude\n')).toEqual({ ppid: 4000, name: '/usr/local/bin/claude' });
		expect(parsePsLine(' 12 /Applications/My App/tool')).toEqual({ ppid: 12, name: '/Applications/My App/tool' });
		expect(parsePsLine('')).toBeUndefined();
		expect(parsePsLine('abc claude')).toBeUndefined();
	});

	it('Windows: one "<pid> <ppid> <name>" line per process, CRLF, names with spaces', () => {
		const table = parseWindowsTable(
			'19512 8024 claude.exe\r\n8024 23664 powershell.exe\r\n5 4 Memory Compression\r\nnoise\r\n'
		);

		expect(table.get(19512)).toEqual({ ppid: 8024, name: 'claude.exe' });
		expect(table.get(5)).toEqual({ ppid: 4, name: 'Memory Compression' });
		expect(table.size).toBe(3);
	});

	it('a Windows chain read from such a table finds claude.exe', () => {
		const table = parseWindowsTable('1 2 node.exe\n2 3 bash.exe\n3 4 claude.exe\n4 0 powershell.exe\n');

		expect(findAgentSessionPid({ pid: 1, read: pid => table.get(pid), env: {} })).toBe(3);
	});

	it('an OS with no reader reads nothing: the walk is an error', () => {
		expect(findAgentSessionPid({ pid: 10, read: osProcessReader('aix'), env: {} })).toEqual(
			expect.stringContaining('cannot be read')
		);
	});
});
