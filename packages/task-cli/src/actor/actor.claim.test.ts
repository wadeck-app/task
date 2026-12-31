// Claims through the actor: the winner is the first in the log, the same on every node and on redelivery. An applier reads the
// message only: never its clock, never the processes of its machine.
import { derivedTaskId, localHolderMachine } from '@wadeck-app/task-core';

import { AT, cutAfterWrite, harness } from './actor.testkit.js';
import type { Harness, Sent } from './actor.testkit.js';

const A = derivedTaskId('setup-create-a');
const NOW = '2026-11-14T10:00:00.000Z';
const HALF_WAY = '2026-11-14T10:15:00.000Z';
const END = '2026-11-14T10:30:00.000Z';
const LATER = '2026-11-14T12:00:00.000Z';

const create: Sent = { id: 'setup-create-a', operation: 'create', input: { title: 'a', status: 'backlog' } };
const claim = (id: string, claimedBy: string, more: Record<string, unknown> = {}): Sent => ({
	id,
	operation: 'claim',
	input: { id: A, claimedBy, now: NOW, leaseUntil: END, ...more },
	at: AT + 10,
});
const release = (id: string, more: Record<string, unknown> = {}): Sent => ({
	id,
	operation: 'release',
	input: { id: A, ...more },
	at: AT + 20,
});

async function withTask(): Promise<Harness> {
	const h = await harness();
	expect((await h.send(create)).result).toBe('applied');
	h.events.length = 0;
	return h;
}

/** The events of a node, without what names its own copy of the project. */
const said = (h: Harness): unknown[] =>
	h.events.map(({ name, payload }) => {
		const {
			taskProjectId: _id,
			taskProjectName: _name,
			taskProjectPath: _path,
			...rest
		} = payload as unknown as Record<string, unknown>;
		return { name, ...rest };
	});
const stored = (h: Harness): unknown => h.snapshot();

describe('claim and release through the actor', () => {
	const log: Sent[] = [
		claim('claim-first-1', 'w1'),
		claim('claim-second', 'w2', { now: HALF_WAY, leaseUntil: LATER }),
		claim('claim-renewal', 'w1', { now: HALF_WAY, leaseUntil: LATER, renew: 'true' }),
		release('release-of-w2', { claimedBy: 'w2' }),
		release('release-of-w1', { claimedBy: 'w1' }),
		claim('claim-third-1', 'w2'),
	];

	it('the same log ends the same on two nodes, with the first claim as the winner', async () => {
		const nodes = [await withTask(), await withTask()];
		const answers = [];
		for (const h of nodes) {
			const results = [];
			// Without -v these are messages of schema 1: the old rules (an own live claim needs renew).
			for (const message of log) results.push((await h.send(message)).result);
			answers.push(results);
		}
		expect(answers[0]).toEqual(['applied', 'refused', 'applied', 'refused', 'applied', 'applied']);
		expect(answers[1]).toEqual(answers[0]);
		expect(stored(nodes[1]!)).toEqual(stored(nodes[0]!));
		expect(nodes[0]!.task(A)).toMatchObject({ assignee: 'w2', claimUntil: END });
		expect(said(nodes[1]!)).toEqual(said(nodes[0]!));
		expect(nodes[0]!.events.map(e => (e.payload as unknown as { outcome: string }).outcome)).toEqual([
			'claimed',
			'renewed',
			'released',
			'claimed',
		]);
	});

	it.each<[string, Sent[], Sent, string]>([
		['claim', [], claim('under-test-1', 'w1'), 'claim'],
		['a takeover', [claim('setup-claim-1', 'w1')], claim('under-test-2', 'w2', { force: 'true' }), 'claim'],
		['release', [claim('setup-claim-1', 'w1')], release('under-test-3'), 'release'],
	])('%s cut after its write then redelivered ends like one delivery', async (_name, before, message, write) => {
		const uncut = await withTask();
		const cut = await withTask();
		for (const h of [uncut, cut]) {
			for (const earlier of before) await h.send(earlier);
			h.events.length = 0;
		}
		await uncut.send(message);
		expect((await cut.send(message, { openStorage: cutAfterWrite([write]) })).result).toBe('failed');
		expect((await cut.send({ ...message, redelivery: true })).result).toBe('applied');
		expect(stored(cut)).toEqual(stored(uncut));
		expect(said(cut)).toEqual(said(uncut));
	});

	const held = (pid: number): Sent =>
		claim('setup-claim-held', 'w1', {
			leaseUntil: LATER,
			holderHost: localHolderMachine().host,
			holderPid: pid,
		});
	const taker = (more: Record<string, unknown> = {}): Sent =>
		claim('under-test-take', 'w2', {
			now: HALF_WAY,
			leaseUntil: LATER,
			holderHost: localHolderMachine().host,
			holderPid: 1,
			...more,
		});

	it('never looks at the processes of its machine: a dead holder stays without the sender saying so', async () => {
		const h = await withTask();
		await h.send(held(2_000_000_000));
		const answer = await h.send(taker());
		expect([answer.result, h.task(A)['assignee']]).toEqual(['refused', 'w1']);
	});

	it('takes the holder the message names as gone, whatever runs here', async () => {
		const h = await withTask();
		await h.send(held(process.pid));
		const answer = await h.send(taker({ goneHolderPid: process.pid }));
		expect([answer.result, h.task(A)['assignee']]).toEqual(['applied', 'w2']);
	});

	it('a gone holder that no longer holds the task frees nothing', async () => {
		const h = await withTask();
		await h.send(held(4242));
		expect((await h.send(taker({ goneHolderPid: 4243 }))).result).toBe('refused');
	});

	it('a claim of a closed task is refused', async () => {
		const h = await withTask();
		await h.send({ id: 'close-the-task', operation: 'updateStatus', input: { id: A, status: 'done' } });
		const answer = await h.send(claim('claim-closed-1', 'w1'));
		expect([answer.result, h.task(A)['assignee']]).toEqual(['refused', undefined]);
	});

	it('a node that only knows an older schema is told to wait, not to refuse', async () => {
		const h = await withTask();
		const answer = await h.send({
			...claim('claim-newer-1', 'w1'),
			command: `task claim -v 5 -p ${h.project.name}`,
		});
		expect(answer.result).toBe('unavailable');
	});

	it('the current schema: a leased set replaces the assignee and a release unsets it; an old claim keeps the responsible person', async () => {
		const run = async (version: number): Promise<unknown[]> => {
			const h = await withTask();
			const send = (message: Sent) =>
				h.send({ ...message, command: `task ${message.operation} -v ${version} -p ${h.project.name}` });
			const set: Sent = { id: 'set-the-boss', operation: 'setAssignee', input: { id: A, assignee: 'boss' } };
			await h.send({ ...set, command: `task setAssignee -v ${version === 4 ? 2 : 1} -p ${h.project.name}` });
			expect((await send(claim('claim-under-1', 'w1'))).result).toBe('applied');
			const held = h.task(A)['assignee'];
			expect((await send(release('release-it-1', { claimedBy: 'w1' }))).result).toBe('applied');
			return [held, h.task(A)['assignee']];
		};
		expect(await run(4)).toEqual(['w1', undefined]);
		expect(await run(3)).toEqual(['w1', 'boss']);
	});
});
