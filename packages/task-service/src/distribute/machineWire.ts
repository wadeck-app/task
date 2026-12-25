// Adapter 1 of the TaskWire port: the `machine` CLI (`machine send`, `machine inbox`, delivered in machine 4e4da74). Every word that goes
// in the command line is validated here (no shell metacharacter); the payload travels on stdin only. The process call is injected: tests
// give a fake `machine`, production uses nodeMachineExec.ts.
import { WireError, type SendReceipt, type TaskWire, type WireMessage } from './wire.js';

export interface MachineExecResult {
	exitCode: number | null;
	stdout: string;
	stderr: string;
}
/** Runs `machine <args>` with `stdin` on its standard input. Rejects only when the process cannot start. */
export type MachineExec = (args: string[], stdin?: string) => Promise<MachineExecResult>;

const WORD = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function word(value: string, what: string): string {
	if (!WORD.test(value)) {
		throw new WireError(
			`The ${what} "${value}" cannot go in a machine command.`,
			`Use letters, digits, ".", "_", ":" and "-" (128 characters at most, starting with a letter or digit).`
		);
	}
	return value;
}

function failure(args: string[], result: MachineExecResult): WireError {
	const text = result.stderr.trim() || result.stdout.trim() || '(no output)';
	const usage = result.exitCode === 2;
	const unknown = result.exitCode === 3;
	return new WireError(
		`machine ${args[0] ?? ''} failed (exit ${String(result.exitCode)}): ${text}`,
		unknown
			? 'The machine is unknown here: check the name with `machine list`.'
			: usage
				? 'machine refused the arguments: update machine and task (`machine cli update`, `task cli update`).'
				: 'Run the same machine command by hand to see the cause; the hint printed by machine is the fix.'
	);
}

function json(args: string[], result: MachineExecResult): Record<string, unknown> {
	try {
		const parsed: unknown = JSON.parse(result.stdout);
		if (typeof parsed === 'object' && parsed !== null) return parsed as Record<string, unknown>;
	} catch {
		// reported below
	}
	throw failure(args, result);
}

export function createMachineWire(exec: MachineExec): TaskWire {
	return {
		transport: 'machine',
		async send(peer, topic, payload, key): Promise<SendReceipt> {
			const args = ['send', word(peer, 'machine name'), word(topic, 'topic'), '--stdin', '--key', word(key, 'message key'), '--json'];
			const result = await exec(args, payload);
			// Exit 0 = acknowledged, exit 1 WITH a document = queued in the outbox (not a failure, never sent again). The document, not the exit
			// code, tells: block A of machine will make a queued send exit 0.
			if (result.exitCode !== 0 && result.exitCode !== 1) throw failure(args, result);
			const doc = json(args, result);
			const status = doc['status'];
			if (status !== 'acked' && status !== 'waiting') throw failure(args, result);
			const id = doc['id'];
			return {
				status: status === 'acked' ? 'delivered' : 'queued',
				duplicate: doc['delivery'] === 'duplicate',
				...(typeof id === 'string' ? { id } : {}),
			};
		},

		async receive(topic): Promise<WireMessage[]> {
			const args = ['inbox', '--topic', word(topic, 'topic'), '--json'];
			const result = await exec(args);
			if (result.exitCode !== 0) throw failure(args, result);
			const messages = json(args, result)['messages'];
			if (!Array.isArray(messages)) throw failure(args, result);
			return messages.map((raw: unknown): WireMessage => {
				const m = raw as Record<string, unknown>;
				if (typeof m['id'] !== 'string' || typeof m['peer'] !== 'string' || typeof m['payloadBase64'] !== 'string') {
					throw failure(args, result);
				}
				return {
					id: m['id'],
					topic: typeof m['topic'] === 'string' ? m['topic'] : topic,
					peer: m['peer'],
					payload: Buffer.from(m['payloadBase64'], 'base64').toString('utf8'),
				};
			});
		},

		async ack(id): Promise<void> {
			const args = ['inbox', 'ack', word(id, 'message id')];
			const result = await exec(args);
			if (result.exitCode !== 0) throw failure(args, result);
		},
	};
}
