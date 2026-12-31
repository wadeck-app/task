import { localHolderMachine, probeHolderProcess, processStartToken, sameHolderMachine } from './holderProcess';
import type { ProbeDeps } from './holderProcess';

// What the OS says about the process behind a claim. Every probe here is injected (no real process is judged but this one).
const here = { host: 'box', machineId: 'm1' };
const gone = (): never => {
	throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
};
const denied = (): never => {
	throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' });
};
const deps = (extra: ProbeDeps): ProbeDeps => ({ machine: () => here, ...extra });

describe('probeHolderProcess', () => {
	it('is dead when the OS says there is no such process', () => {
		expect(probeHolderProcess({ ...here, pid: 10 }, deps({ signal: gone }))).toBe('dead');
	});

	it('is alive when the process answers, and when it exists but belongs to someone else (EPERM)', () => {
		expect(probeHolderProcess({ ...here, pid: 10 }, deps({ signal: () => undefined }))).toBe('alive');
		expect(probeHolderProcess({ ...here, pid: 10 }, deps({ signal: denied }))).toBe('alive');
	});

	it('is unknown for any other error of the OS: no guess', () => {
		const odd = (): never => {
			throw Object.assign(new Error('weird'), { code: 'EWEIRD' });
		};

		expect(probeHolderProcess({ ...here, pid: 10 }, deps({ signal: odd }))).toBe('unknown');
	});

	it('is unknown for a holder with no pid, and for a holder on another machine (nothing is signalled)', () => {
		let signalled = 0;
		const signal = (): void => {
			signalled++;
		};

		expect(probeHolderProcess({ ...here }, deps({ signal }))).toBe('unknown');
		expect(probeHolderProcess({ host: 'other', pid: 10 }, deps({ signal }))).toBe('unknown');
		expect(probeHolderProcess({ host: 'box', machineId: 'm2', pid: 10 }, deps({ signal }))).toBe('unknown');
		expect(signalled).toBe(0);
	});

	it('a pid that now has another start time is another process: dead', () => {
		const answer = probeHolderProcess(
			{ ...here, pid: 10, procStart: 'linux:100' },
			deps({ signal: () => undefined, startOf: () => 'linux:999' })
		);

		expect(answer).toBe('dead');
	});

	it('the same start time is the same process: alive', () => {
		expect(
			probeHolderProcess(
				{ ...here, pid: 10, procStart: 'linux:100' },
				deps({ signal: () => undefined, startOf: () => 'linux:100' })
			)
		).toBe('alive');
	});

	it('a start time that cannot be read now is never a reason to say dead', () => {
		expect(
			probeHolderProcess(
				{ ...here, pid: 10, procStart: 'linux:100' },
				deps({ signal: () => undefined, startOf: () => undefined })
			)
		).toBe('alive');
	});

	it('a holder that recorded no start is judged by the pid alone and the start is not even read', () => {
		let read = 0;

		const answer = probeHolderProcess(
			{ ...here, pid: 10 },
			deps({
				signal: () => undefined,
				startOf: () => {
					read++;
					return 'x';
				},
			})
		);

		expect(answer).toBe('alive');
		expect(read).toBe(0);
	});
});

describe('sameHolderMachine', () => {
	it('compares the machine ids when both exist, else the host names', () => {
		expect(sameHolderMachine({ host: 'a', machineId: '1' }, { host: 'b', machineId: '1' })).toBe(true);
		expect(sameHolderMachine({ host: 'a', machineId: '1' }, { host: 'a', machineId: '2' })).toBe(false);
		expect(sameHolderMachine({ host: 'a', machineId: '1' }, { host: 'a' })).toBe(true);
		expect(sameHolderMachine({ host: 'a' }, { host: 'b' })).toBe(false);
	});
});

describe('the real OS', () => {
	it('names this machine, hashes the machine id (a raw id never leaves) and is stable between calls', () => {
		const machine = localHolderMachine();

		expect(machine.host).not.toBe('');
		if (machine.machineId !== undefined) expect(machine.machineId).toMatch(/^[0-9a-f]{32}$/);
		expect(localHolderMachine()).toBe(machine);
	});

	it('finds this very process alive, with a start token that stays the same when it carries one', () => {
		const alive = probeHolderProcess({ ...localHolderMachine(), pid: process.pid });
		const token = processStartToken(process.pid);

		expect(alive).toBe('alive');
		if (token !== undefined) {
			expect(processStartToken(process.pid)).toBe(token);
			expect(probeHolderProcess({ ...localHolderMachine(), pid: process.pid, procStart: token })).toBe('alive');
			expect(probeHolderProcess({ ...localHolderMachine(), pid: process.pid, procStart: `${token}-other` })).toBe(
				'dead'
			);
		}
	});

	it('finds a pid no system hands out dead, and has no start token for it or for a bad pid', () => {
		expect(probeHolderProcess({ ...localHolderMachine(), pid: 2_000_000_000 })).toBe('dead');
		expect(processStartToken(2_000_000_000)).toBeUndefined();
		expect(processStartToken(0)).toBeUndefined();
		expect(processStartToken(1.5)).toBeUndefined();
	});
});
