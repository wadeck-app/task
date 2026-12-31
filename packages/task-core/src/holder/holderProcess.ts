// The process behind a claim: who this process is (host, machine id), when a process started, and whether the process a claim names is
// still there. Only what the OS says, no guess: a start time that cannot be read is `undefined`, a process that cannot be judged is
// `unknown`. The one place of task-core that reads /proc or spawns a probe (see fsAllowlist in architecture/rules.ts).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';

import type { ClaimHolder } from '../tasks/taskFields.js';

/** `dead` only when the OS says the process does not exist (or is not the one the claim started); `unknown` whenever this machine cannot tell. */
export type HolderLiveness = 'alive' | 'dead' | 'unknown';

/** Judges the process of a holder. Injectable: the real one asks the OS. */
export type HolderProbe = (holder: ClaimHolder) => HolderLiveness;

/** The part of {@link ClaimHolder} that says which machine this is. */
export type HolderMachine = Pick<ClaimHolder, 'host' | 'machineId'>;

const run = (file: string, args: string[]): string | undefined => {
	try {
		return execFileSync(file, args, {
			encoding: 'utf8',
			timeout: 10_000,
			windowsHide: true,
			stdio: ['ignore', 'pipe', 'ignore'],
		});
	} catch {
		return undefined;
	}
};

// The raw id of the machine, or undefined when this OS gives none without a new dependency. It is hashed before it leaves this file:
// a claim may be written to a forge issue, and the raw id of a machine is not for publishing.
function rawMachineId(): string | undefined {
	if (process.platform === 'linux') {
		for (const file of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
			try {
				const text = fs.readFileSync(file, 'utf8').trim();
				if (text !== '') return text;
			} catch {
				// this file is absent or unreadable: the next one, then no id
			}
		}
		return undefined;
	}
	if (process.platform === 'win32') {
		const out = run('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid']);
		return out === undefined ? undefined : /MachineGuid\s+REG_SZ\s+(\S+)/.exec(out)?.[1];
	}
	if (process.platform === 'darwin') {
		const out = run('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']);
		return out === undefined ? undefined : /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(out)?.[1];
	}
	return undefined;
}

let cachedMachine: HolderMachine | undefined;

/** This machine: its host name and, where the OS gives one, a one-way hash of its machine id (stable across restarts, not reversible). */
export function localHolderMachine(): HolderMachine {
	if (cachedMachine === undefined) {
		const raw = rawMachineId();
		cachedMachine = {
			host: os.hostname(),
			...(raw === undefined
				? {}
				: { machineId: createHash('sha256').update(`task-holder-machine:${raw}`).digest('hex').slice(0, 32) }),
		};
	}
	return cachedMachine;
}

/** Two holders are on the same machine: by machine id when both have one (host names collide, ids do not), else by host name. */
export function sameHolderMachine(a: HolderMachine, b: HolderMachine): boolean {
	if (a.machineId !== undefined && b.machineId !== undefined) return a.machineId === b.machineId;
	return a.host === b.host;
}

/**
 * An opaque token of the start of process `pid`, equal for the same process and different for another process that reuses the pid;
 * undefined when this OS gives none or the process is not there. Linux: the start tick of /proc/<pid>/stat. macOS: `ps -o lstart`.
 * Windows: the start time through PowerShell (a few hundred milliseconds).
 */
export function processStartToken(pid: number): string | undefined {
	if (!Number.isInteger(pid) || pid < 1) return undefined;
	if (process.platform === 'linux') {
		try {
			const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
			// "pid (comm) state ppid ...": comm may hold spaces and parentheses, so the fields are counted after the LAST ")".
			// Field 22 (starttime) is the 20th after it.
			const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
			const ticks = fields[19];
			return ticks === undefined || ticks === '' ? undefined : `linux:${ticks}`;
		} catch {
			return undefined;
		}
	}
	if (process.platform === 'darwin') {
		const out = run('ps', ['-o', 'lstart=', '-p', String(pid)])?.trim();
		return out === undefined || out === '' ? undefined : `ps:${out}`;
	}
	if (process.platform === 'win32') {
		const out = run('powershell.exe', [
			'-NoProfile',
			'-NonInteractive',
			'-Command',
			`(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`,
		])?.trim();
		return out === undefined || out === '' ? undefined : `win:${out}`;
	}
	return undefined;
}

export interface ProbeDeps {
	/** Signal 0 to a pid: throws the Node error when there is no such process. */
	signal?: (pid: number) => void;
	startOf?: (pid: number) => string | undefined;
	machine?: () => HolderMachine;
}

/**
 * Whether the process a holder names is still there, judged on THIS machine only (a holder on another machine is `unknown`: only the
 * lease end ends its claim). A holder with no pid is `unknown`. A process that exists but whose start differs from the recorded one is
 * another process on a reused pid: `dead`. A start that cannot be read, now or when the claim was made, is never a reason to say `dead`.
 */
export function probeHolderProcess(holder: ClaimHolder, deps: ProbeDeps = {}): HolderLiveness {
	if (holder.pid === undefined) return 'unknown';
	if (!sameHolderMachine(holder, (deps.machine ?? localHolderMachine)())) return 'unknown';
	try {
		(deps.signal ?? ((pid: number) => process.kill(pid, 0)))(holder.pid);
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code === 'ESRCH') return 'dead';
		// EPERM: the process exists but belongs to someone else. Any other error: this OS cannot tell.
		if (code !== 'EPERM') return 'unknown';
	}
	if (holder.procStart === undefined) return 'alive';
	const now = (deps.startOf ?? processStartToken)(holder.pid);
	if (now === undefined) return 'alive';
	return now === holder.procStart ? 'alive' : 'dead';
}
