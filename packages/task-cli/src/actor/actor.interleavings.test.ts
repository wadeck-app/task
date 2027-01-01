// D-SCENARIO-TESTS: generated interleavings of create / claim / release / status / comment from several senders, as one log that
// several nodes apply, each with its own crashes, redeliveries and catch-up. No clock, no sleep, no process: every time comes from
// the message, and the generator is seeded. A failure prints its seed; `TASK_SEED=<n>` replays that one.
import { derivedTaskId } from '@wadeck-app/task-core';

import { AT, cutAfterWrite, harness } from './actor.testkit.js';
import type { Answer, Harness, Sent } from './actor.testkit.js';

const SEEDS = process.env['TASK_SEED'] === undefined ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [Number(process.env['TASK_SEED'])];
const WORKERS = ['w1', 'w2', 'w3'];
const WRITES = ['create', 'claim', 'release', 'updateStatus', 'addComment'];
const BASE = Date.parse('2026-11-14T10:00:00.000Z');
const SHARED = [derivedTaskId('setup-create-a'), derivedTaskId('setup-create-b')];

/** mulberry32: the same seed gives the same sequence on every machine. */
function random(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const pick = <T>(next: () => number, items: readonly T[]): T => items[Math.floor(next() * items.length)]!;

const iso = (minutes: number): string => new Date(BASE + minutes * 60_000).toISOString();

/** A message of the log, still without its time: that is given by its place in the log. */
type Proposed = (minute: number) => Sent & { version?: number };

function commandsOf(next: () => number, sender: number): Proposed[] {
	const worker = WORKERS[sender]!;
	return Array.from({ length: 6 }, (_, n): Proposed => {
		const id = `sender-${sender}-message-${n}`;
		const task = pick(next, SHARED);
		const kind = pick(next, ['claim', 'claim', 'claim', 'release', 'comment', 'create', 'keyed', 'status'] as const);
		const lease = 1 + Math.floor(next() * 8);
		const renew = next() < 0.3;
		const status = pick(next, ['backlog', 'in-progress', 'done']);
		switch (kind) {
			case 'claim':
				return minute => ({
					id,
					operation: 'claim',
					version: 4,
					input: { id: task, claimedBy: worker, now: iso(minute), leaseUntil: iso(minute + lease), ...(renew ? { renew: 'true' } : {}) },
				});
			case 'release':
				return () => ({ id, operation: 'release', version: 4, input: { id: task, claimedBy: worker } });
			case 'comment':
				return () => ({ id, operation: 'addComment', input: { id: task, text: `from ${worker} ${n}` } });
			case 'create':
				return () => ({ id, operation: 'create', input: { title: `of ${worker} ${n}`, status: 'backlog' } });
			// Two senders use the same key and content: one task.
			case 'keyed':
				return () => ({ id, operation: 'create', input: { title: 'keyed', status: 'backlog', idempotencyKey: 'shared-key-1' } });
			case 'status':
				return () => ({ id, operation: 'updateStatus', input: { id: task, status } });
		}
	});
}

/** One total order that keeps the order of each sender, then each message gets the time of its place. */
function logOf(next: () => number): (Sent & { version?: number })[] {
	const queues = WORKERS.map((_, sender) => commandsOf(next, sender));
	const order: Proposed[] = [];
	while (queues.some(q => q.length > 0)) order.push(pick(next, queues.filter(q => q.length > 0)).shift()!);
	const setup: Proposed[] = ['a', 'b'].map(name => () => ({
		id: `setup-create-${name}`,
		operation: 'create',
		input: { title: name, status: 'backlog' },
	}));
	return [...setup, ...order].map((make, position) => ({ ...make(position), at: AT + position * 60 }));
}

function addressed(h: Harness, { version, ...message }: Sent & { version?: number }): Sent {
	return version === undefined ? message : { ...message, command: `task ${message.operation} -v ${version} -p ${h.project.name}` };
}

/** The events of a node, without what names its own copy of the project. */
const said = (h: Harness): unknown[] =>
	h.events.map(({ name, payload }) => {
		const { taskProjectId: _id, taskProjectName: _name, taskProjectPath: _path, ...rest } = payload as unknown as Record<string, unknown>;
		return { name, ...rest };
	});

interface Lease {
	worker: string;
	until: number;
}

/** Applies the log without faults and checks, message by message, that no accepted claim takes a live lease from someone else. */
async function reference(h: Harness, log: (Sent & { version?: number })[]): Promise<Answer[]> {
	const leases = new Map<string, Lease>();
	const answers: Answer[] = [];
	for (const message of log) {
		const answer = await h.send(addressed(h, message));
		expect(['applied', 'refused'], `${message.id} ${message.operation}: ${answer.reason}`).toContain(answer.result);
		answers.push(answer);
		const input = message.input as { id: string; claimedBy: string; now: string; leaseUntil: string; status: string };
		if (answer.result !== 'applied') continue;
		if (message.operation === 'claim') {
			const held = leases.get(input.id);
			const live = held !== undefined && held.until > Date.parse(input.now);
			expect(live && held.worker !== input.claimedBy, `${message.id}: ${input.claimedBy} took the live lease of ${held?.worker}`).toBe(false);
			leases.set(input.id, { worker: input.claimedBy, until: Date.parse(input.leaseUntil) });
			expect(h.task(input.id)['assignee']).toBe(input.claimedBy);
		}
		if (message.operation === 'release') leases.delete(input.id);
		// A closed task keeps no lease to defend.
		if (message.operation === 'updateStatus' && input.status === 'done') leases.delete(input.id);
	}
	return answers;
}

describe('a keyed create repeated after the journal lifetime', () => {
	const create = (id: string, day: number): Sent => ({
		id,
		operation: 'create',
		input: { title: 'keyed', status: 'backlog', idempotencyKey: 'shared-key-1' },
		at: AT + day * 24 * 3600,
	});

	it('is judged by the time of the messages, so every node makes the same tasks', async () => {
		const nodes = [await harness(), await harness()];
		for (const h of nodes) {
			for (const message of [create('first-create-1', 0), create('within-lifetime', 6), create('after-lifetime-1', 14)]) {
				expect((await h.send(message)).result).toBe('applied');
			}
		}

		expect(nodes[1]!.snapshot()).toEqual(nodes[0]!.snapshot());
		// Two tasks: the repeat of day 6 answered the first, the one of day 14 made another.
		expect(Object.keys(nodes[0]!.snapshot()).filter(file => file.startsWith('tasks/'))).toHaveLength(2);
	});
});

describe('what a node logs of a change made elsewhere', () => {
	const id = derivedTaskId('setup-create-a');

	it.each([false, true])('names the project, the task and the new status (catch-up: %s)', async catchup => {
		const h = await harness();
		await h.send({ id: 'setup-create-a', operation: 'create', input: { title: 'secret title', status: 'backlog' }, catchup });
		await h.send({ id: 'set-it-in-progress', operation: 'updateStatus', input: { id, status: 'in-progress' }, catchup });

		const changes = h.logs.filter(line => line.includes('change '));

		expect(changes).toEqual([
			expect.stringContaining(`change onTaskCreated project=${h.project.name} task=${id} status=backlog`),
			expect.stringContaining(`change onStatusChange project=${h.project.name} task=${id} status=in-progress`),
		]);
		expect(h.logs.join('\n')).not.toContain('secret title');
	});
});

describe('generated interleavings of the log (seeded)', () => {
	it.each(SEEDS)(
		'seed %i: same order, same state on every node, whatever crashes, redeliveries and catch-up each one has',
		async seed => {
			const log = logOf(random(seed));
			const clean = await harness();
			const crashing = await harness();
			const late = await harness();
			const answers = await reference(clean, log);
			const results = answers.map(a => a.result);

			// Dies after the first write of a message, then gets it again.
			const faults = random(seed + 1000);
			const crashed: string[] = [];
			for (const message of log) {
				const sent = addressed(crashing, message);
				const first = await crashing.send(sent, faults() < 0.4 ? { openStorage: cutAfterWrite(WRITES) } : {});
				crashed.push(first.result === 'failed' ? (await crashing.send({ ...sent, redelivery: true })).result : first.result);
			}

			// Behind the others (no event), and its answers get lost: the daemon delivers the same message again.
			const lost = random(seed + 2000);
			const caughtUp: string[] = [];
			for (const message of log) {
				const sent = { ...addressed(late, message), catchup: true };
				const first = await late.send(sent);
				caughtUp.push(first.result);
				if (lost() < 0.4) {
					const stored = late.snapshot();
					expect((await late.send({ ...sent, redelivery: true })).result, `${message.id} redelivered`).toBe(first.result);
					expect(late.snapshot(), `${message.id} redelivered changes nothing`).toEqual(stored);
				}
			}

			expect(crashed).toEqual(results);
			expect(caughtUp).toEqual(results);
			expect(crashing.snapshot()).toEqual(clean.snapshot());
			expect(late.snapshot()).toEqual(clean.snapshot());
			expect(said(crashing)).toEqual(said(clean));
			expect(late.events).toEqual([]);
		},
		60_000
	);
});
