// One configuration value picks the transport: TASK_TRANSPORT (no default). An unknown value is an error, never a fallback, and
// ordering is the network layer's business, never the domain's. Adapters: `machine` (machine send / inbox),
// `ssh` (direct, stub). A request to ONE worker is point-to-point; replicated state (claim, result) goes through distributeSubmit.ts. No transport detail reaches the domain: it sees only TaskWire.
import { createMachineWire, type MachineExec } from './machineWire.js';
import { createNodeMachineExec } from './nodeMachineExec.js';
import { NoTransportError, TransportNotImplementedError, UnknownTransportError, type TaskWire } from './wire.js';

export const TRANSPORTS = ['machine', 'ssh'] as const;

export interface SelectDeps {
	exec?: MachineExec;
}

/** The transport named by the configuration value. */
export function selectWire(value: string | undefined, deps: SelectDeps = {}): TaskWire {
	// No default: a real network call happens only when somebody chose the transport on purpose.
	if (value === undefined || value.trim() === '') throw new NoTransportError(TRANSPORTS);
	const name = value.trim();
	switch (name) {
		case 'machine':
			return createMachineWire(deps.exec ?? createNodeMachineExec());
		case 'ssh':
			throw new TransportNotImplementedError('ssh', 'a direct ssh adapter is planned as a second thin adapter of TaskWire');
		default:
			throw new UnknownTransportError(name, TRANSPORTS);
	}
}
