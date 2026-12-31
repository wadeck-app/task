import type { TaskBackend } from '@wadeck-app/task-core';
import { AssigneeExpectationError, PartialWriteError } from '@wadeck-app/task-core';

import type { TaskServiceContext } from '../context/context.js';
import { createTestContext, type TestContext } from '../testing/testHelpers.js';
import { addComment } from './write/comments.js';
import { createTask, CreatedTaskIncompleteError } from './write/createTask.js';
import { executeDelete, planDelete } from './write/deleteTasks.js';
import { setStatus } from './write/setStatus.js';
import { setTaskText } from './write/setTaskText.js';
import { setTaskAssignee } from './assignment/taskAssignee.js';

const WRITES = [
	'create',
	'updateStatus',
	'setText',
	'setTitle',
	'setDescription',
	'setMeta',
	'setPriority',
	'setAssignee',
	'addComment',
	'addAttachments',
	'deleteTask',
	'deleteTasks',
];

/** The context's backend as a use case sees it: every write it calls is recorded; `eventsBy` replaces the publisher of the answers. */
function spy(ctx: TaskServiceContext, eventsBy?: 'applier'): { ctx: TaskServiceContext; calls: string[] } {
	const calls: string[] = [];
	const real = ctx.store;
	const store = new Proxy(real, {
		get(target, property) {
			const value = Reflect.get(target, property) as unknown;
			if (typeof value !== 'function') return value;
			return async (...args: unknown[]) => {
				if (WRITES.includes(String(property))) calls.push(String(property));
				const answer = (await (value as (...a: unknown[]) => unknown).apply(target, args)) as object;
				return eventsBy !== undefined && WRITES.includes(String(property)) ? { ...answer, eventsBy } : answer;
			};
		},
	}) as TaskBackend;
	return { ctx: { ...ctx, store }, calls };
}

const AT = '2027-01-01T00:00:00.000Z';

describe('one storage operation per user action', () => {
	let t: TestContext;
	beforeEach(() => {
		t = createTestContext();
	});
	afterEach(() => t.cleanup());

	it('a create with requester, priority and not-before is one create, with the events in the order of before', async () => {
		const { ctx, calls } = spy(t.ctx);
		const { task, events } = await createTask(ctx, {
			title: 'All of it',
			requester: 'lead',
			priority: 'high',
			notBefore: '2027-01-01T01:00:00+01:00',
		});

		expect(calls).toEqual(['create']);
		expect(task).toMatchObject({ priority: 'high', meta: { requester: 'lead', notBefore: AT } });
		expect(task).not.toHaveProperty('eventsBy');
		expect(events.map(event => event.name)).toEqual([
			'onTaskCreated',
			'onTaskPriorityChanged',
			'onTaskMetaChanged',
		]);
		expect(events[2]?.payload).toMatchObject({ key: 'notBefore', newValue: AT });
	});

	it('a priority that fails after the create reports the task, the fix and the events of what was stored', async () => {
		t.ctx.store.setPriority = () => Promise.reject(new Error('disk full'));

		const error = await createTask(t.ctx, { title: 'Half', priority: 'high' }).then(
			() => undefined,
			(caught: unknown) => caught as CreatedTaskIncompleteError
		);

		expect(error).toBeInstanceOf(CreatedTaskIncompleteError);
		const [only] = await t.ctx.store.list();
		expect(error!.message).toBe(`task ${only!.id} was created but its priority could not be stored: disk full`);
		expect(error!.hint).toBe(`Set it with: task set-priority ${only!.id} high`);
		expect(error!.events.map(event => event.name)).toEqual(['onTaskCreated']);
		expect(error!.cause).toBeInstanceOf(PartialWriteError);
	});

	it('a set deletion is one deleteTasks, events deepest first with what each deletion did', async () => {
		const parent = (await createTask(t.ctx, { title: 'Parent' })).task;
		const child = (await createTask(t.ctx, { title: 'Child', parent: parent.id })).task;
		const other = (await createTask(t.ctx, { title: 'Other' })).task;
		await t.ctx.store.addLink(other.id, 'blockedBy', child.id);
		const { ctx, calls } = spy(t.ctx);

		const plan = await planDelete(ctx, { selector: { kind: 'ids', ids: [parent.id, child.id] } });
		const { deletedCount, events } = await executeDelete(ctx, plan);

		expect(calls).toEqual(['deleteTasks']);
		expect(deletedCount).toBe(2);
		expect(events.map(event => event.payload)).toMatchObject([
			{ taskId: child.id, parentId: parent.id, orphanedChildIds: [], removedLinkCount: 1 },
			{ taskId: parent.id, orphanedChildIds: [], removedLinkCount: 0 },
		]);
	});

	it('a title and a description changed together are one setText', async () => {
		const made = (await createTask(t.ctx, { title: 'Old' })).task;
		const { ctx, calls } = spy(t.ctx);

		const { events } = await setTaskText(ctx, { id: made.id, title: 'New', description: 'Body' });

		expect(calls).toEqual(['setText']);
		expect(events.map(event => event.payload)).toMatchObject([
			{ field: 'title', oldValue: 'Old', newValue: 'New' },
			{ field: 'description', newValue: 'Body' },
		]);
	});

	it('set-assignee hands expected to the storage: a stale one is refused and raises nothing', async () => {
		const made = (await createTask(t.ctx, { title: 'Owned' })).task;
		await setTaskAssignee(t.ctx, { id: made.id, assignee: 'w1', expected: null });

		await expect(setTaskAssignee(t.ctx, { id: made.id, assignee: 'w2', expected: null })).rejects.toBeInstanceOf(
			AssigneeExpectationError
		);
		const { events } = await setTaskAssignee(t.ctx, { id: made.id, assignee: 'w2', expected: ' w1 ' });
		expect(events).toHaveLength(1);
	});

	it('publishes nothing for a write whose result says the applier does', async () => {
		const made = (await createTask(t.ctx, { title: 'Applied elsewhere' })).task;
		const { ctx } = spy(t.ctx, 'applier');

		expect((await createTask(ctx, { title: 'x', priority: 'high' })).events).toEqual([]);
		expect((await setStatus(ctx, { id: made.id, status: 'done' })).events).toEqual([]);
		expect((await setTaskText(ctx, { id: made.id, title: 'y' })).events).toEqual([]);
		expect((await setTaskAssignee(ctx, { id: made.id, assignee: 'w' })).events).toEqual([]);
		expect((await addComment(ctx, { id: made.id, text: 'c' })).events).toEqual([]);
		const plan = await planDelete(ctx, { selector: { kind: 'ids', ids: [made.id] } });
		expect((await executeDelete(ctx, plan)).events).toEqual([]);
	});
});
