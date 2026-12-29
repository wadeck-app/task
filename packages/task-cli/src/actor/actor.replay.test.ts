// A redelivery ends like one delivery: every carried operation, cut right after its storage write and redelivered, leaves the same
// files and publishes the same events as an uncut run.
import { derivedCommentId, derivedTaskId } from '@wadeck-app/task-core';

import { AT, cutAfterWrite, harness } from './actor.testkit.js';
import type { Harness, Sent } from './actor.testkit.js';

const A = derivedTaskId('setup-create-a');
const B = derivedTaskId('setup-create-b');
const C = derivedTaskId('setup-create-c');
const COMMENT = derivedCommentId('setup-comment-1');
const LONG = `first version ${'x'.repeat(300)}`;

const setup = (n: number, operation: string, input: unknown): Sent => ({
	id: `setup-${operation === 'create' ? 'create' : operation === 'addComment' ? 'comment' : 'step'}-${n}`,
	operation,
	input,
	at: AT + Number(n),
});
const create = (letter: string, offset: number): Sent => ({
	id: `setup-create-${letter}`,
	operation: 'create',
	input: { title: `task ${letter}`, status: 'backlog' },
	at: AT + offset,
});
// All in one second, as a script would send them: each message still has its own instant.
const step = (id: string, operation: string, input: unknown): Sent => ({ id, operation, input, at: AT + 100 });
const comment: Sent = { ...setup(1, 'addComment', { id: A, text: LONG }), at: AT + 50 };

const CASES: { name: string; before?: Sent[]; message: Sent; writes: string }[] = [
	{ name: 'create', writes: 'create', message: step('under-test-1', 'create', { title: 'new', status: 'backlog', parentId: A }) },
	{
		name: 'create with everything and a key',
		writes: 'create',
		message: step('under-test-2', 'create', {
			title: 'full',
			description: 'body',
			status: 'backlog',
			priority: 'high',
			requester: 'flow',
			notBefore: '2027-05-01T00:00:00.000Z',
			idempotencyKey: 'key-00000001',
		}),
	},
	{ name: 'updateStatus', writes: 'updateStatus', message: step('under-test-3', 'updateStatus', { id: A, status: 'done' }) },
	{
		name: 'updateStatus unblocking a task',
		before: [step('setup-link-1', 'addLink', { id: B, type: 'blockedBy', targetId: A })],
		writes: 'updateStatus',
		message: step('under-test-4', 'updateStatus', { id: A, status: 'done' }),
	},
	{ name: 'setText', writes: 'setText', message: step('under-test-5', 'setText', { id: A, title: 't2', description: 'd2' }) },
	{ name: 'setType', writes: 'setType', message: step('under-test-6', 'setType', { id: A, type: 'bug' }) },
	{
		name: 'clearType',
		before: [step('setup-type-1', 'setType', { id: A, type: 'bug' })],
		writes: 'clearType',
		message: step('under-test-7', 'clearType', { id: A }),
	},
	{ name: 'addLabel', writes: 'addLabel', message: step('under-test-8', 'addLabel', { id: A, label: 'ui' }) },
	{
		name: 'removeLabel',
		before: [step('setup-label-1', 'addLabel', { id: A, label: 'ui' })],
		writes: 'removeLabel',
		message: step('under-test-9', 'removeLabel', { id: A, label: 'ui' }),
	},
	{ name: 'setMeta', writes: 'setMeta', message: step('under-test-10', 'setMeta', { id: A, key: 'k', value: 'v' }) },
	{
		name: 'removeMeta',
		before: [step('setup-meta-01', 'setMeta', { id: A, key: 'k', value: 'v' })],
		writes: 'removeMeta',
		message: step('under-test-11', 'removeMeta', { id: A, key: 'k' }),
	},
	{ name: 'setParent', writes: 'setParent', message: step('under-test-12', 'setParent', { id: B, parentId: A }) },
	{
		name: 'removeParent',
		before: [step('setup-parent-1', 'setParent', { id: B, parentId: A })],
		writes: 'removeParent',
		message: step('under-test-13', 'removeParent', { id: B }),
	},
	{ name: 'addLink', writes: 'addLink', message: step('under-test-14', 'addLink', { id: A, type: 'blockedBy', targetId: B }) },
	{
		name: 'removeLink',
		before: [step('setup-link-2', 'addLink', { id: A, type: 'blockedBy', targetId: B })],
		writes: 'removeLink',
		message: step('under-test-15', 'removeLink', { id: A, type: 'blockedBy', targetId: B }),
	},
	{ name: 'addComment', writes: 'addComment', message: step('under-test-16', 'addComment', { id: A, text: 'hi' }) },
	{
		name: 'editComment (the old text is longer than the activity preview)',
		before: [comment],
		writes: 'editComment',
		message: step('under-test-17', 'editComment', { id: A, commentId: COMMENT, text: 'edited' }),
	},
	{
		name: 'removeComment',
		before: [comment],
		writes: 'removeComment',
		message: step('under-test-18', 'removeComment', { id: A, commentId: COMMENT }),
	},
	{ name: 'setPriority', writes: 'setPriority', message: step('under-test-19', 'setPriority', { id: A, priority: 'high' }) },
	{
		name: 'clearPriority',
		before: [step('setup-prio-01', 'setPriority', { id: A, priority: 'high' })],
		writes: 'clearPriority',
		message: step('under-test-20', 'clearPriority', { id: A }),
	},
	{
		name: 'setAssignee',
		writes: 'setAssignee',
		message: step('under-test-21', 'setAssignee', { id: A, assignee: 'worker', expected: '' }),
	},
	{
		name: 'clearAssignee',
		before: [step('setup-assign-1', 'setAssignee', { id: A, assignee: 'worker' })],
		writes: 'clearAssignee',
		message: step('under-test-22', 'clearAssignee', { id: A }),
	},
	{
		name: 'deleteTasks',
		before: [
			step('setup-parent-2', 'setParent', { id: C, parentId: A }),
			step('setup-link-3', 'addLink', { id: C, type: 'blockedBy', targetId: B }),
		],
		writes: 'deleteTasks',
		message: step('under-test-23', 'deleteTasks', { ids: [{ id: A }, { id: B }] }),
	},
];

async function prepared(before: Sent[] = []): Promise<Harness> {
	const h = await harness();
	for (const message of [create('a', 1), create('b', 2), create('c', 3), ...before]) {
		expect(await h.send(message)).toMatchObject({ result: 'applied' });
	}
	h.events.length = 0;
	return h;
}

/** Events and files without what names the project (two runs use two projects). */
function outcome(h: Harness): { events: unknown; files: unknown } {
	const events = h.events.map(({ name, payload }) => {
		const { taskProjectId: _i, taskProjectName: _n, taskProjectPath: _p, ...rest } = payload as unknown as Record<string, unknown>;
		return { name, payload: rest };
	});
	const files = h.snapshot();
	// The journal of keyed creates stamps its entries with the real clock.
	if (files['idempotency.json'] !== undefined) {
		files['idempotency.json'] = files['idempotency.json'].replace(/"at":"[^"]+"/g, '"at":"-"');
	}
	return { events, files };
}

describe('actor redelivery', () => {
	it.each(CASES)('$name: cut after the write then redelivered ends like one delivery', async ({ before, message, writes }) => {
		const uncut = await prepared(before);
		expect(await uncut.send(message)).toMatchObject({ result: 'applied' });
		expect(uncut.events.length).toBeGreaterThan(0);

		const cut = await prepared(before);
		expect(await cut.send(message, { openStorage: cutAfterWrite([writes]) })).toMatchObject({ result: 'failed' });
		expect(cut.events).toEqual([]);
		expect(await cut.send({ ...message, redelivery: true })).toMatchObject({ result: 'applied' });

		expect(outcome(cut)).toEqual(outcome(uncut));
	});

	it('dying while publishing: the redelivery republishes the same events and writes nothing again', async () => {
		const h = await prepared();
		const message = step('under-test-30', 'updateStatus', { id: A, status: 'done' });
		const dying = { createSink: () => ({ deliver: () => Promise.reject(new Error('the process died')) }) };
		expect(await h.send(message, dying)).toMatchObject({ result: 'failed' });
		const files = h.snapshot();

		expect(await h.send({ ...message, redelivery: true })).toMatchObject({ result: 'applied' });
		expect(h.events).toHaveLength(1);
		expect(h.events[0]).toMatchObject({ name: 'onStatusChange', payload: { oldStatus: 'backlog', newStatus: 'done' } });
		expect(h.snapshot()).toEqual(files);
	});

	it('a redelivery after done (the answer was lost) republishes unchanged and changes nothing', async () => {
		const h = await prepared();
		const message = step('under-test-31', 'addLabel', { id: A, label: 'ui' });
		await h.send(message);
		const files = h.snapshot();
		await h.send({ ...message, redelivery: true });
		expect(h.events).toHaveLength(2);
		expect(h.events[1]).toEqual(h.events[0]);
		expect(h.snapshot()).toEqual(files);
	});

	it('forgets the previous message when the next one arrives (no trace kept)', async () => {
		const h = await prepared();
		await h.send(step('under-test-32', 'addLabel', { id: A, label: 'one' }));
		await h.send(step('under-test-33', 'addLabel', { id: A, label: 'two' }));
		const { readdirSync } = await import('node:fs');
		expect(readdirSync(`${h.configDir}/actor`)).toEqual(['under-test-33.json']);
	});

	it('the same id with another content is never applied', async () => {
		const h = await prepared();
		await h.send(step('under-test-34', 'addLabel', { id: A, label: 'one' }));
		const answer = await h.send(step('under-test-34', 'addLabel', { id: A, label: 'two' }));
		expect(answer.result).toBe('failed');
		expect(h.task(A)['labels']).toEqual(['one']);
	});

	it('a catch-up publishes nothing and logs each suppressed event', async () => {
		const h = await prepared([step('setup-link-4', 'addLink', { id: B, type: 'blockedBy', targetId: A })]);
		const message = step('under-test-35', 'updateStatus', { id: A, status: 'done' });
		expect(await h.send({ ...message, catchup: true })).toMatchObject({ result: 'applied' });
		expect(h.events).toEqual([]);
		expect(h.logs.filter(line => line.includes('suppressed'))).toHaveLength(2);
	});

	it('a keyed create repeated by another message is applied as a duplicate, without event', async () => {
		const h = await prepared();
		const input = { title: 'once', status: 'backlog', idempotencyKey: 'key-00000002' };
		await h.send(step('under-test-36', 'create', input));
		const files = h.snapshot();
		h.events.length = 0;
		const answer = await h.send(step('under-test-37', 'create', input));
		expect(answer).toMatchObject({ result: 'applied' });
		expect(answer.reason).toContain(derivedTaskId('under-test-36'));
		expect(h.events).toEqual([]);
		expect(h.snapshot()).toEqual(files);
	});
});
