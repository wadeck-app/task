// The state table of docs/claude/priority-claim.md (set without lease, set with lease, unset), one case per cell, and the replay of
// messages written under the previous schema (`legacyAssignment` stamp). `next` is covered in task-service (nextTask.table.test.ts).
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { OperationStamp } from '../operations/operationStamp.js';
import {
	AssigneeExpectationError,
	TaskClaimedError,
	TaskNotClaimedError,
	TaskReleaseRefusedError,
} from '../tasks/taskFields.js';
import { TaskStore } from './TaskStore.js';

let dir: string;
let store: TaskStore;
beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-store-assignment-'));
	store = new TaskStore(dir);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const inMinutes = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();
const lease = (name: string, extra: object = {}) => ({
	claimedBy: name,
	now: new Date().toISOString(),
	leaseUntil: inMinutes(30),
	renew: true,
	...extra,
});

/** A task in a given state of the table; `me` is the name the actions use. */
type State = 'unassigned' | 'human' | 'liveOwn' | 'liveOther' | 'expiredOwn' | 'expiredOther' | 'oldClaim';
function taskIn(state: State): string {
	const { id } = store.create('t', 'backlog');
	if (state === 'unassigned') return id;
	if (state === 'human') store.setAssignee(id, 'human');
	else if (state === 'oldClaim') {
		patch(id, { assignee: 'boss', claimedBy: 'other', claimedAt: inMinutes(-1), leaseUntil: inMinutes(30) });
	} else {
		const name = state.endsWith('Own') ? 'me' : 'other';
		const past = state.startsWith('expired');
		store.claim(id, {
			claimedBy: name,
			now: inMinutes(past ? -60 : 0),
			leaseUntil: inMinutes(past ? -30 : 30),
		});
	}
	return id;
}
function patch(id: string, fields: object): void {
	const file = path.join(dir, `${id}.json`);
	const found = fs.existsSync(file) ? file : path.join(dir, 'tasks', `${id}.json`);
	fs.writeFileSync(found, JSON.stringify({ ...(JSON.parse(fs.readFileSync(found, 'utf8')) as object), ...fields }));
}
const held = (id: string) => {
	const { assignee, claimUntil } = store.get(id);
	return { assignee, leased: claimUntil !== undefined };
};
const LIVE_OF_ANOTHER: State[] = ['liveOther', 'oldClaim'];

describe('state table: set without a lease', () => {
	it.each(['unassigned', 'human', 'liveOwn', 'expiredOwn', 'expiredOther'] as State[])(
		'%s: assigned, no expiry',
		state => {
			const id = taskIn(state);
			store.setAssignee(id, 'me');
			expect(held(id)).toEqual({ assignee: 'me', leased: false });
		}
	);

	it.each(LIVE_OF_ANOTHER)('%s: refused, then taken with force or a matching expected', state => {
		for (const options of [{ force: true }, { expected: 'other' }]) {
			const id = taskIn(state);
			expect(() => store.setAssignee(id, 'me')).toThrow(TaskClaimedError);
			expect(held(id)).toEqual({ assignee: 'other', leased: true });
			store.setAssignee(id, 'me', options);
			expect(held(id)).toEqual({ assignee: 'me', leased: false });
		}
	});

	it('a wrong expected is refused', () => {
		const id = taskIn('liveOther');
		expect(() => store.setAssignee(id, 'me', { expected: 'x' })).toThrow(AssigneeExpectationError);
	});
});

describe('state table: set with a lease', () => {
	it.each(['unassigned', 'human', 'expiredOwn', 'expiredOther'] as State[])('%s: held under a lease', state => {
		const id = taskIn(state);
		store.claim(id, lease('me'));
		expect(held(id)).toEqual({ assignee: 'me', leased: true });
	});

	it('liveOwn: renewed', () => {
		const id = taskIn('liveOwn');
		const until = inMinutes(90);
		expect(store.claim(id, lease('me', { leaseUntil: until })).outcome).toBe('renewed');
		expect(store.get(id).claimUntil).toBe(until);
	});

	it.each(LIVE_OF_ANOTHER)('%s: refused, then taken with force or a matching expected', state => {
		for (const extra of [{ force: true }, { expected: 'other' }]) {
			const id = taskIn(state);
			expect(() => store.claim(id, lease('me'))).toThrow(TaskClaimedError);
			expect(store.claim(id, lease('me', extra)).previousAssignee).toBe('other');
			expect(held(id)).toEqual({ assignee: 'me', leased: true });
		}
	});
});

describe('state table: unset', () => {
	it('unassigned: nothing to do', () => {
		const id = taskIn('unassigned');
		store.clearAssignee(id);
		expect(held(id)).toEqual({ assignee: undefined, leased: false });
		expect(() => store.release(id, { claimedBy: 'me' })).toThrow(TaskNotClaimedError);
	});

	it.each(['human', 'expiredOwn', 'expiredOther'] as State[])('%s: cleared', state => {
		const id = taskIn(state);
		store.clearAssignee(id);
		expect(held(id)).toEqual({ assignee: undefined, leased: false });
	});

	it.each(['liveOwn', ...LIVE_OF_ANOTHER] as State[])('%s: refused without the holder name or force', state => {
		const holder = state === 'liveOwn' ? 'me' : 'other';
		const id = taskIn(state);
		expect(() => store.clearAssignee(id)).toThrow(TaskClaimedError);
		expect(() => store.release(id, {})).toThrow(TaskClaimedError);
		expect(() => store.release(id, { claimedBy: 'x' })).toThrow(TaskReleaseRefusedError);
		store.release(id, { claimedBy: holder });
		expect(held(id)).toEqual({ assignee: undefined, leased: false });
		const forced = taskIn(state);
		store.release(forced, { force: true });
		expect(held(forced)).toEqual({ assignee: undefined, leased: false });
	});
});

describe('old data', () => {
	it('claimedBy reads as the assignee, with the lease as claimUntil; the old keys are gone', () => {
		const id = taskIn('oldClaim');
		const record = store.get(id) as unknown as Record<string, unknown>;
		expect(record['assignee']).toBe('other');
		expect(record['claimUntil']).toBeTypeOf('string');
		for (const key of ['claimedBy', 'claimedAt', 'leaseUntil']) expect(record).not.toHaveProperty(key);
	});

	it('a record written before claimedBy existed (the holder in assignee) keeps its assignee, leased', () => {
		const id = taskIn('unassigned');
		const claimUntil = inMinutes(30);
		patch(id, { assignee: 'w1', claimedAt: inMinutes(-1), leaseUntil: claimUntil });
		expect(store.get(id)).toMatchObject({ assignee: 'w1', claimUntil });
		expect(store.get(id)).not.toHaveProperty('formerAssignee');
	});

	// A message of the previous schema applies with its old rules on every node, whenever that node applies it.
	it('replays of old messages keep the responsible person apart from the claim', () => {
		let n = 0;
		const old = <T>(run: () => T): T => {
			const stamp: OperationStamp = { id: `legacy-0${n}`, at: inMinutes(n++ / 60), legacyAssignment: true };
			return store.withStamp(stamp, run);
		};
		const id = taskIn('unassigned');
		old(() => store.setAssignee(id, 'boss'));
		old(() => store.claim(id, { claimedBy: 'w', now: inMinutes(0), leaseUntil: inMinutes(30) }));
		expect(held(id)).toEqual({ assignee: 'w', leased: true });
		expect(() =>
			old(() => store.claim(id, { claimedBy: 'w', now: inMinutes(0), leaseUntil: inMinutes(30) }))
		).toThrow(TaskClaimedError);
		old(() => store.setAssignee(id, 'lead'));
		expect(held(id)).toEqual({ assignee: 'w', leased: true });
		old(() => store.addComment(id, 'unrelated'));
		old(() => store.release(id, { claimedBy: 'w' }));
		expect(held(id)).toEqual({ assignee: 'lead', leased: false });
	});
});
