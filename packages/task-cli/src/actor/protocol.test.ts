import { claimLine, doneLine, parseDelivery, stampTime } from './protocol.js';
import { parseActorCommand } from '@wadeck-app/task-core';

const delivery = {
	v: 1,
	id: 'proposal-0001',
	index: 7,
	actor: 'task',
	command: 'task create -p demo',
	stdin: '{}',
	at: 1_800_000_000,
	author: 'machine-a',
	attempt: 1,
	redelivery: false,
	catchup: false,
};

describe('actor wire protocol', () => {
	it('reads one delivery line', () => {
		expect(parseDelivery(JSON.stringify(delivery))).toEqual({ ok: true, delivery });
	});

	it('cannot answer a line without a readable id', () => {
		for (const line of ['not json', '[]', '{"v":1}', JSON.stringify({ ...delivery, id: 'x\ny' })]) {
			const parsed = parseDelivery(line);
			expect(parsed.ok, line).toBe(false);
			expect(parsed.ok === false && parsed.id, line).toBeUndefined();
		}
	});

	it.each([
		['an unknown protocol version', { v: 2 }, 'update task'],
		['a time that is not in seconds', { at: 1_800_000_000_000 }, 'seconds'],
		['a missing command', { command: undefined }, 'command'],
		['a missing index (an older machine)', { index: undefined }, 'update machine'],
		['an index that is no whole number', { index: 1.5 }, 'index'],
		['a negative index', { index: -1 }, 'index'],
		['a flag that is not a boolean', { catchup: 'no' }, 'catchup'],
	])('answers unavailable for %s', (_name, change, reason) => {
		const parsed = parseDelivery(JSON.stringify({ ...delivery, ...change }));
		expect(parsed).toMatchObject({ ok: false, id: delivery.id });
		expect(parsed.ok === false && parsed.reason).toContain(reason);
	});

	it('takes only the closed command shape', () => {
		expect(parseActorCommand('task setMeta -p My Project')).toEqual({
			operation: 'setMeta',
			project: 'My Project',
			schema: 1,
		});
		for (const command of [
			'task create',
			'task create -p ',
			'task create --project demo',
			'task create -x -p demo',
			'rm create -p demo',
			'task create -p demo\nrm -rf /',
		]) {
			expect(parseActorCommand(command), command).toBeUndefined();
		}
	});

	it('takes a line without stdin as an empty payload', () => {
		const { stdin: _stdin, ...line } = delivery;
		expect(parseDelivery(JSON.stringify(line))).toEqual({ ok: true, delivery: { ...delivery, stdin: '' } });
	});

	it('gives the messages of one second distinct instants in log order, the same at each delivery', () => {
		const at = 1_800_000_000;
		expect(stampTime({ at, index: 7 })).toBe('2027-01-15T08:00:00.007Z');
		expect(stampTime({ at, index: 7 })).toBe(stampTime({ at, index: 7 }));
		expect(stampTime({ at, index: 8 }) > stampTime({ at, index: 7 })).toBe(true);
		expect(stampTime({ at, index: 12_345 })).toBe('2027-01-15T08:00:00.345Z');
	});

	it('writes the two answer lines', () => {
		expect(claimLine('proposal-0001')).toBe('{"v":1,"claim":"proposal-0001"}\n');
		expect(doneLine('proposal-0001', 'refused', 'no\nway')).toBe(
			'{"v":1,"done":"proposal-0001","result":"refused","reason":"no\\nway"}\n'
		);
	});
});
