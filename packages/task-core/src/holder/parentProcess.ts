// Which agent session stands behind this command: the nearest ancestor process named `claude`. Only what the OS says, no guess: a chain
// that cannot be read, or that holds no such process, is an error naming what was read, never a pid of our own or a silent "no pid".
// The second place of task-core (with holderProcess.ts) that reads /proc or spawns a probe (see fsAllowlist in architecture/rules.ts).
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';

/** One process of the table: its parent and its executable name (a path or an extension may be there; see {@link normalizeProcessName}). */
export interface ProcessInfo {
	ppid: number;
	name: string;
}

/** The parent and the name of `pid`; undefined when this OS cannot say (the process is gone, or the table cannot be read). Injectable. */
export type ProcessReader = (pid: number) => ProcessInfo | undefined;

/** The most hops a walk makes: a real chain (shell, wrappers, the agent) is a handful. */
export const MAX_PARENT_HOPS = 32;

/** A Windows path to `Claude.EXE` and `/usr/bin/claude` both give `claude`: the last path segment, lower case, without `.exe`. */
export function normalizeProcessName(name: string): string {
	const base = name.trim().split(/[\\/]/).pop() ?? '';
	return base.toLowerCase().replace(/\.exe$/, '');
}

export type ParentWalk = { ok: true; pid: number; chain: string[] } | { ok: false; reason: string; chain: string[] };

const describe = (pid: number, info: ProcessInfo | undefined): string =>
	`${pid}${info === undefined ? ' (unreadable)' : ` ${info.name}`}`;

/**
 * Walks up from the parent of `startPid` and returns the nearest ancestor whose name is `wanted` (normalized). Stops with a reason, and
 * the chain it read, when a process cannot be read, the chain loops, ends without a match, or passes {@link MAX_PARENT_HOPS}.
 */
export function findAncestor(startPid: number, wanted: string, read: ProcessReader): ParentWalk {
	const chain: string[] = [];
	const seen = new Set<number>([startPid]);
	const first = read(startPid);
	if (first === undefined)
		return { ok: false, reason: `the process ${startPid} of this command cannot be read`, chain };
	let pid = first.ppid;
	for (let hop = 0; hop < MAX_PARENT_HOPS; hop++) {
		if (!Number.isInteger(pid) || pid < 1)
			return { ok: false, reason: `the chain ends without a process named ${wanted}`, chain };
		if (seen.has(pid)) return { ok: false, reason: `the chain loops back to process ${pid}`, chain };
		seen.add(pid);
		const info = read(pid);
		chain.push(describe(pid, info));
		if (info === undefined) return { ok: false, reason: `the parent process ${pid} cannot be read`, chain };
		if (normalizeProcessName(info.name) === wanted) return { ok: true, pid, chain };
		pid = info.ppid;
	}
	return { ok: false, reason: `no process named ${wanted} within ${MAX_PARENT_HOPS} parents`, chain };
}

const run = (file: string, args: string[]): string | undefined => {
	try {
		return execFileSync(file, args, {
			encoding: 'utf8',
			timeout: 15_000,
			windowsHide: true,
			stdio: ['ignore', 'pipe', 'ignore'],
		});
	} catch {
		return undefined;
	}
};

/** Linux `/proc/<pid>/stat`: "pid (comm) state ppid ..."; comm may hold spaces and parentheses, so the fields are read after the LAST ")". */
export function parseLinuxStat(stat: string): ProcessInfo | undefined {
	const open = stat.indexOf('(');
	const close = stat.lastIndexOf(')');
	if (open < 0 || close < open) return undefined;
	const ppid = Number(stat.slice(close + 2).split(' ')[1]);
	return Number.isInteger(ppid) ? { ppid, name: stat.slice(open + 1, close) } : undefined;
}

/** macOS `ps -o ppid=,comm= -p <pid>`: "  123 /usr/local/bin/claude" (comm is a path, and may hold spaces). */
export function parsePsLine(text: string): ProcessInfo | undefined {
	const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(text);
	return match === null ? undefined : { ppid: Number(match[1]), name: match[2]! };
}

/** Windows: one line per process, "<pid> <ppid> <name>" (the name is the rest of the line: it may hold spaces). */
export function parseWindowsTable(text: string): Map<number, ProcessInfo> {
	const table = new Map<number, ProcessInfo>();
	for (const line of text.split(/\r?\n/)) {
		const match = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
		if (match !== null) table.set(Number(match[1]), { ppid: Number(match[2]), name: match[3]! });
	}
	return table;
}

/** The reader of this OS. Windows reads the whole process table once (one PowerShell call, about a second), the others one process at a time. */
export function osProcessReader(platform: NodeJS.Platform = process.platform): ProcessReader {
	if (platform === 'linux') {
		return pid => {
			try {
				return parseLinuxStat(fs.readFileSync(`/proc/${pid}/stat`, 'utf8'));
			} catch {
				return undefined;
			}
		};
	}
	if (platform === 'darwin') {
		return pid => {
			const out = run('ps', ['-o', 'ppid=,comm=', '-p', String(pid)]);
			return out === undefined ? undefined : parsePsLine(out);
		};
	}
	if (platform === 'win32') {
		let table: Map<number, ProcessInfo> | undefined;
		return pid => {
			if (table === undefined) {
				const out = run('powershell.exe', [
					'-NoProfile',
					'-NonInteractive',
					'-Command',
					'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name)" }',
				]);
				table = out === undefined ? new Map() : parseWindowsTable(out);
			}
			return table.get(pid);
		};
	}
	return () => undefined;
}

export interface AgentSessionDeps {
	pid?: number;
	read?: ProcessReader;
	env?: NodeJS.ProcessEnv;
}

/**
 * The pid of the agent session, or the error text naming what was read and the fix. First the `CLAUDE_PID` variable of the session, but
 * only when that process exists and is named `claude` (a stale or foreign value is never trusted); else the nearest ancestor process named
 * `claude`. The walk alone breaks on Windows when a launcher process exited (an MSYS `exec` leaves a dead parent pid): seen on the first
 * real run, 2026-12-08. Never falls back to another pid.
 */
export function findAgentSessionPid(deps: AgentSessionDeps = {}): number | string {
	const reader = deps.read ?? osProcessReader();
	const fromEnv = Number((deps.env ?? process.env)['CLAUDE_PID']);
	if (Number.isSafeInteger(fromEnv) && fromEnv > 0) {
		const info = reader(fromEnv);
		if (info !== undefined && normalizeProcessName(info.name) === 'claude') return fromEnv;
	}
	const walk = findAncestor(deps.pid ?? process.pid, 'claude', reader);
	if (walk.ok) return walk.pid;
	const read = walk.chain.length === 0 ? 'nothing' : walk.chain.join(' <- ');
	return `--holder-pid auto found no agent session: ${walk.reason} (read: ${read}). Give the process id of the agent session yourself: --holder-pid <pid>.`;
}
