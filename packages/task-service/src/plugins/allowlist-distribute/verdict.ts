// What the answers of the machines mean for the command: the first rule that matches wins. Only "every awake machine applied" is a
// success; anything task cannot tell for sure is an unknown outcome.
import {
	DistributedWriteFailedError,
	DistributedWriteRefusedError,
	WriteBlockedError,
	WriteOutcomeUnknownError,
} from '@wadeck-app/task-core';
import type { MachineReport } from '@wadeck-app/task-core';

import { oneLine } from './client.js';
import { BLOCKED_FIX, UNAVAILABLE_FIX, UNKNOWN_FIX } from './product.js';

export interface WriteReceipt {
	operationId: string;
	appliedOn: string[];
	/** Asleep at submission: they apply it when they wake. Never blocking. */
	deferredOn: string[];
	/** Machines where the project is not registered (or the message was skipped): listed, not judged. */
	ignoredOn: string[];
	/** What a machine that applied it said about it (a config sync: what changed there). */
	notes?: Record<string, string>;
}

export function judge({
	id,
	complete,
	machines: answered,
}: {
	id: string;
	complete: boolean;
	machines: readonly MachineReport[];
}): WriteReceipt {
	const machines = answered.map(machine => ({
		...machine,
		...(machine.reason === undefined ? {} : { reason: oneLine(machine.reason) }),
		...(machine.fix === undefined ? {} : { fix: oneLine(machine.fix) }),
	}));
	const on = (state: string): string[] => machines.filter(m => m.state === state).map(m => m.machine);
	const failedHint = 'Fix the failing machine, then compare the task on each machine before doing anything again.';
	const applied = on('applied');
	const refused = on('refused');
	if (on('failed').length > 0) throw new DistributedWriteFailedError(id, machines, false, failedHint);
	if (applied.length > 0 && refused.length > 0) throw new DistributedWriteFailedError(id, machines, true, failedHint);
	const judged = machines.filter(m => m.state !== 'pending-delivered-on-wake' && m.state !== 'ignored');
	if (refused.length > 0 && judged.every(m => m.state === 'refused'))
		throw new DistributedWriteRefusedError(id, machines);
	const blocked = machines.find(m => m.state === 'blocked');
	if (blocked !== undefined) throw new WriteBlockedError(id, machines, BLOCKED_FIX(blocked.blockedOn ?? id));
	if (on('unavailable').length > 0) throw new WriteBlockedError(id, machines, UNAVAILABLE_FIX);
	const unsure = judged.filter(m => m.state !== 'applied');
	if (!complete || unsure.length > 0 || applied.length === 0) {
		const reason =
			unsure.length > 0
				? `no final answer from ${unsure.map(m => m.machine).join(', ')}`
				: applied.length === 0
					? 'no machine reports it applied'
					: 'the answer is incomplete';
		throw new WriteOutcomeUnknownError(id, reason, UNKNOWN_FIX(id), machines);
	}
	const own = machines.find(m => m.self === true);
	if (own !== undefined && own.state !== 'applied') {
		const hint =
			own.state === 'ignored'
				? `Register the project on this machine under the same name (project add <dir>) and remove it from distribute.ignoreProjects. ${UNKNOWN_FIX(id)}`
				: UNKNOWN_FIX(id);
		throw new WriteOutcomeUnknownError(id, `this machine did not apply it (${own.state})`, hint, machines);
	}
	const notes = Object.fromEntries(
		machines.flatMap(m =>
			m.state === 'applied' && m.reason !== undefined && m.reason !== '' ? [[m.machine, m.reason]] : []
		)
	);
	return {
		...(Object.keys(notes).length === 0 ? {} : { notes }),
		operationId: id,
		appliedOn: applied,
		deferredOn: on('pending-delivered-on-wake'),
		ignoredOn: on('ignored'),
	};
}
