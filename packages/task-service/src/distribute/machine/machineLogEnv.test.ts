import { readMachineLogEntry } from './machineLogEnv.js';

describe('readMachineLogEntry', () => {
	const full = {
		MACHINE_LOG_PROPOSAL_ID: 'p',
		MACHINE_LOG_AT: '1766656800',
		MACHINE_LOG_PROPOSER: 'a',
		MACHINE_LOG_SELF: 'b',
	};
	it('converts the epoch to an ISO instant', () => {
		expect(readMachineLogEntry(full).at).toBe('2025-12-25T10:00:00.000Z');
	});
	it('names the missing variable', () => {
		const { MACHINE_LOG_PROPOSER: _drop, ...rest } = full;
		expect(() => readMachineLogEntry(rest)).toThrow(/MACHINE_LOG_PROPOSER is not set/);
	});
	it('never reads MACHINE_LOG_ORIGIN as the actor', () => {
		expect(readMachineLogEntry({ ...full, MACHINE_LOG_ORIGIN: 'spoof' }).actor).toBe('a');
	});
});
