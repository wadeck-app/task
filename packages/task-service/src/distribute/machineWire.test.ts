import { describe, expect, it } from 'vitest';

import { createMachineWire, type MachineExec, type MachineExecResult } from './machineWire.js';
import { selectWire } from './selectWire.js';
import { NoTransportError, TransportNotImplementedError, UnknownTransportError, WireError } from './wire.js';

function fake(answer: (args: string[], stdin?: string) => MachineExecResult): {
	exec: MachineExec;
	calls: { args: string[]; stdin?: string }[];
} {
	const calls: { args: string[]; stdin?: string }[] = [];
	return {
		calls,
		exec: (args, stdin) => {
			calls.push({ args, ...(stdin === undefined ? {} : { stdin }) });
			return Promise.resolve(answer(args, stdin));
		},
	};
}
const ok = (stdout: string, exitCode = 0): MachineExecResult => ({ exitCode, stdout, stderr: '' });

// The wire carries opaque text: it knows no document.
const payload = JSON.stringify({ note: 'Ecrire \u00e9 \u00fc' });

describe('machine wire', () => {
	it('sends the payload on stdin with the key, never in the command line', async () => {
		const m = fake(() => ok('{"id":"m1","status":"acked","delivery":"handled"}'));
		const receipt = await createMachineWire(m.exec).send('mac-m2', 'flow-request', payload, 'abc12345');
		expect(receipt).toEqual({ status: 'delivered', duplicate: false, id: 'm1' });
		expect(m.calls[0]?.args).toEqual(['send', 'mac-m2', 'flow-request', '--stdin', '--key', 'abc12345', '--json']);
		expect(m.calls[0]?.args.join(' ')).not.toContain('Ecrire');
		expect(m.calls[0]?.stdin).toBe(payload);
	});

	it('a queued send (exit 1 with a document) is not a failure; exit 0 queued works too', async () => {
		for (const exitCode of [0, 1]) {
			const m = fake(() => ok('{"id":"m2","status":"waiting"}', exitCode));
			await expect(createMachineWire(m.exec).send('p', 'task', '{}', 'k')).resolves.toMatchObject({ status: 'queued' });
		}
	});

	it('reports a duplicate acknowledged by the addressee', async () => {
		const m = fake(() => ok('{"id":"m1","status":"acked","delivery":"duplicate"}'));
		await expect(createMachineWire(m.exec).send('p', 'task', '{}', 'k')).resolves.toMatchObject({ duplicate: true });
	});

	it('an unknown machine (exit 3) is loud with a fix', async () => {
		const m = fake(() => ({ exitCode: 3, stdout: '', stderr: 'unknown machine' }));
		const error = await createMachineWire(m.exec)
			.send('p', 'task', '{}', 'k')
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(WireError);
		expect((error as WireError).hint).toContain('machine list');
	});

	it('an exit 1 without a document is a failure, not a queued message', async () => {
		const m = fake(() => ({ exitCode: 1, stdout: 'not json', stderr: 'boom' }));
		await expect(createMachineWire(m.exec).send('p', 'task', '{}', 'k')).rejects.toBeInstanceOf(WireError);
	});

	it('refuses a name that could break a command line, before any run', async () => {
		const m = fake(() => ok('{}'));
		await expect(createMachineWire(m.exec).send('a; rm -rf /', 'task', '{}', 'k')).rejects.toBeInstanceOf(WireError);
		expect(m.calls).toEqual([]);
	});

	it('reads the inbox (payload base64, UTF-8) and acknowledges', async () => {
		const m = fake(args =>
			args[0] === 'inbox' && args[1] === 'ack'
				? ok('')
				: ok(
						JSON.stringify({
							messages: [{ id: 'i1', peer: 'yoga6', topic: 'task', payloadBase64: Buffer.from(payload).toString('base64') }],
						})
					)
		);
		const wire = createMachineWire(m.exec);
		const [message] = await wire.receive('task');
		expect(message).toMatchObject({ id: 'i1', peer: 'yoga6', payload });
		await wire.ack('i1');
		expect(m.calls.map(c => c.args.slice(0, 3))).toEqual([
			['inbox', '--topic', 'task'],
			['inbox', 'ack', 'i1'],
		]);
	});
});

describe('transport selection', () => {
	const exec = fake(() => ok('{}')).exec;
	it('machine is selected only on purpose', () => {
		expect(selectWire('machine', { exec }).transport).toBe('machine');
	});
	it('no value is a loud error naming the fix: no default transport, nothing is sent', () => {
		expect(() => selectWire(undefined)).toThrow(NoTransportError);
		try {
			selectWire('  ');
			expect.unreachable('a blank value must not select a transport');
		} catch (error) {
			expect((error as NoTransportError).hint).toContain('TASK_TRANSPORT');
		}
	});
	it('ssh is a loud stub, distribute is no transport, an unknown value is an error, never a fallback', () => {
		expect(() => selectWire('ssh')).toThrow(TransportNotImplementedError);
		expect(() => selectWire('distribute')).toThrow(UnknownTransportError);
		expect(() => selectWire('carrier-pigeon')).toThrow(UnknownTransportError);
	});
});
