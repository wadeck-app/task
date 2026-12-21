import * as fs from 'node:fs';
import * as path from 'node:path';

import type { TaskServiceContext } from '../context/context.js';
import { addComment, editComment, removeComment } from '../tasks/comments.js';
import { createTask } from '../tasks/createTask.js';
import { executeDelete, planDelete } from '../tasks/deleteTasks.js';
import type { TaskEvent } from '../events/events.js';
import { removeParent, setParent } from '../tasks/hierarchy.js';
import { linkTasks, unlinkTasks } from '../tasks/links.js';
import { startRemoteFixture } from '../plugins/remote/testHelpers.js';
import type { RemoteFixture } from '../plugins/remote/testHelpers.js';
import { setStatus } from '../tasks/setStatus.js';
import { clearTaskAssignee, setTaskAssignee } from '../tasks/taskAssignee.js';
import { claimTask, releaseTask } from '../tasks/taskClaim.js';
import { clearTaskPriority, setTaskPriority } from '../tasks/taskPriority.js';
import { addLabel, removeLabel, setMeta, setType, unsetMeta, unsetType } from '../tasks/taskFields.js';
import { setTaskText } from '../tasks/setTaskText.js';
import { createTestContext } from '../testing/testHelpers.js';
import { checkAgainstSchema } from '../events/jsonSchemaCheck.js';
import { queueEventDeclarations } from '../events/queueEventDeclarations.js';

// The server raises the queue events of a remote project from the port operations it sees (serverOperations.ts); the use cases build
// the same events for a local project from the records they read. This test runs ONE scenario through the use cases three times --
// over a local backend, and over a remote backend (the events the use cases build on the client, and the events the server raised) --
// and requires the three event streams to be equal. A rule changed in one place and not in the other fails here.

type Trace = Array<{ step: string; events: unknown; refused?: string }>;

const PROJECT_KEYS = ['taskProjectId', 'taskProjectName', 'taskProjectPath'];

function normalize(events: readonly TaskEvent[], names: Map<string, string>): unknown {
	const rename = (value: unknown): unknown => {
		if (typeof value === 'string') return names.get(value) ?? value;
		if (Array.isArray(value)) return value.map(rename);
		if (typeof value === 'object' && value !== null) {
			return Object.fromEntries(
				Object.entries(value)
					.filter(([key]) => !PROJECT_KEYS.includes(key))
					.map(([key, item]) => [key, rename(item)])
			);
		}
		return value;
	};
	// What travels as JSON: a key set to undefined is absent.
	return JSON.parse(JSON.stringify(events.map(event => ({ name: event.name, payload: rename(event.payload) }))));
}

async function scenario(ctx: TaskServiceContext): Promise<{ trace: Trace; names: Map<string, string> }> {
	const names = new Map<string, string>();
	const trace: Trace = [];
	const label = (name: string, id: string): string => {
		names.set(id, name);
		return id;
	};
	const step = async (name: string, run: () => Promise<{ events: TaskEvent[] }>): Promise<void> => {
		try {
			const result = await run();
			trace.push({ step: name, events: normalize(result.events, names) });
		} catch (error) {
			trace.push({
				step: name,
				events: [],
				refused: error instanceof Error ? error.constructor.name : 'unknown',
			});
		}
	};

	let a = '';
	let b = '';
	let c = '';
	let d = '';
	let e = '';
	await step('create A', async () => {
		const result = await createTask(ctx, { title: 'Alpha', description: 'Alpha body' });
		a = label('A', result.task.id);
		return result;
	});
	await step('create B under A', async () => {
		const result = await createTask(ctx, { title: 'Beta', parent: a });
		b = label('B', result.task.id);
		return result;
	});
	await step('create C', async () => {
		const result = await createTask(ctx, { title: 'Gamma' });
		c = label('C', result.task.id);
		return result;
	});
	await step('create D', async () => {
		const result = await createTask(ctx, { title: 'Delta' });
		d = label('D', result.task.id);
		return result;
	});
	await step('create E under B', async () => {
		const result = await createTask(ctx, { title: 'Epsilon', parent: b });
		e = label('E', result.task.id);
		return result;
	});
	// A keyed create raises its event once; the repeat finds the task of the first attempt and raises none (local, client and server alike).
	const KEYED = 'parity-key-0001';
	let f = '';
	await step('create F with an idempotency key', async () => {
		const result = await createTask(ctx, { title: 'Zeta' }, { idempotencyKey: KEYED });
		f = label('F', result.task.id);
		return result;
	});
	await step('repeat the create of F with the same key: a duplicate, no event', async () => {
		const result = await createTask(ctx, { title: 'Zeta' }, { idempotencyKey: KEYED });
		if (result.duplicate !== true || label('F', result.task.id) !== f) throw new Error('the repeat did not find F');
		return result;
	});

	await step('B blockedBy C', () => linkTasks(ctx, { id: b, type: 'blockedBy', target: c }));
	await step('D blockedBy A', () => linkTasks(ctx, { id: d, type: 'blockedBy', target: a }));
	await step('C blocks D (inverse name)', () => linkTasks(ctx, { id: c, type: 'blocks', target: d }));
	await step('unlink C blocks D', () => unlinkTasks(ctx, { id: c, type: 'blocks', target: d }));
	await step('refused: B blockedBy B', () => linkTasks(ctx, { id: b, type: 'blockedBy', target: b }));

	await step('type bug', () => setType(ctx, { id: a, type: 'bug' }));
	await step('type bug again', () => setType(ctx, { id: a, type: 'bug' }));
	await step('type feature', () => setType(ctx, { id: a, type: 'feature' }));
	await step('unset type', () => unsetType(ctx, { id: a }));
	await step('unset type again', () => unsetType(ctx, { id: a }));

	await step('label x', () => addLabel(ctx, { id: a, label: 'x' }));
	await step('label x again', () => addLabel(ctx, { id: a, label: 'x' }));
	await step('remove label x', () => removeLabel(ctx, { id: a, label: 'x' }));
	await step('remove absent label', () => removeLabel(ctx, { id: a, label: 'x' }));

	await step('meta k=v', () => setMeta(ctx, { id: a, key: 'k', value: 'v' }));
	await step('meta k=v again', () => setMeta(ctx, { id: a, key: 'k', value: 'v' }));
	await step('meta k=w', () => setMeta(ctx, { id: a, key: 'k', value: 'w' }));
	await step('meta e=empty', () => setMeta(ctx, { id: a, key: 'e', value: '' }));
	await step('unset meta k', () => unsetMeta(ctx, { id: a, key: 'k' }));
	await step('unset absent meta', () => unsetMeta(ctx, { id: a, key: 'zz' }));
	await step('meta constructor', () => setMeta(ctx, { id: a, key: 'constructor', value: 'x' }));

	await step('title', () => setTaskText(ctx, { id: a, title: 'Alpha two' }));
	await step('description', () => setTaskText(ctx, { id: a, description: 'a new body' }));
	await step('description again', () => setTaskText(ctx, { id: a, description: 'a new body' }));
	await step('clear description', () => setTaskText(ctx, { id: a, description: '' }));
	await step('title and description', () => setTaskText(ctx, { id: a, title: 'Alpha three', description: 'both' }));
	await step('description equal to the title', () => setTaskText(ctx, { id: b, description: 'Beta' }));

	await step('C in-progress', () => setStatus(ctx, { id: c, status: 'in-progress' }));
	await step('C in-progress again (refused)', () => setStatus(ctx, { id: c, status: 'in-progress' }));
	await step('C done (unblocks B)', () => setStatus(ctx, { id: c, status: 'done' }));
	await step('A done (D blocked by A)', () => setStatus(ctx, { id: a, status: 'done' }));
	await step('B done', () => setStatus(ctx, { id: b, status: 'done' }));
	await step('C back to backlog', () => setStatus(ctx, { id: c, status: 'backlog' }));

	await step('C under D', () => setParent(ctx, { id: c, parent: d }));
	await step('C under D again', () => setParent(ctx, { id: c, parent: d }));
	await step('refused: D under C (cycle)', () => setParent(ctx, { id: d, parent: c }));
	await step('C under E', () => setParent(ctx, { id: c, parent: e }));
	await step('detach C', () => removeParent(ctx, { id: c }));
	await step('refused: detach a root task', () => removeParent(ctx, { id: c }));

	let commentId = '';
	await step('comment', async () => {
		const result = await addComment(ctx, { id: b, text: 'first', author: 'ann' });
		commentId = label('c1', result.comment.id);
		return result;
	});
	await step('comment without author', async () => {
		const result = await addComment(ctx, { id: b, text: 'second' });
		label('c2', result.comment.id);
		return result;
	});
	await step('edit comment', () => editComment(ctx, { id: b, commentId, text: 'first, edited' }));
	await step('edit comment, same text', () => editComment(ctx, { id: b, commentId, text: 'first, edited' }));
	await step('remove comment', () => removeComment(ctx, { id: b, commentId }));
	await step('refused: blank comment', () => addComment(ctx, { id: b, text: '  ' }));

	// Priority, assignee and claim (protocol 2). No lease is left to run out: the server decides the time, a local run uses its own clock.
	await step('priority high', () => setTaskPriority(ctx, { id: d, priority: 'high' }));
	await step('priority high again', () => setTaskPriority(ctx, { id: d, priority: 'high' }));
	await step('priority low', () => setTaskPriority(ctx, { id: d, priority: 'low' }));
	await step('refused: unknown priority', () => setTaskPriority(ctx, { id: d, priority: 'asap' }));
	await step('clear priority', () => clearTaskPriority(ctx, { id: d }));
	await step('clear priority again', () => clearTaskPriority(ctx, { id: d }));

	await step('assignee ann', () => setTaskAssignee(ctx, { id: d, assignee: ' ann ' }));
	await step('assignee ann again', () => setTaskAssignee(ctx, { id: d, assignee: 'ann' }));
	await step('refused: blank assignee', () => setTaskAssignee(ctx, { id: d, assignee: '  ' }));
	await step('clear assignee', () => clearTaskAssignee(ctx, { id: d }));
	await step('clear assignee again', () => clearTaskAssignee(ctx, { id: d }));

	await step('claim by w1', () => claimTask(ctx, { id: d, assignee: 'w1', leaseMinutes: 30 }));
	await step('refused: claim by w2 (live lease)', () => claimTask(ctx, { id: d, assignee: 'w2', leaseMinutes: 30 }));
	await step('refused: claim by w1 without renew', () => claimTask(ctx, { id: d, assignee: 'w1', leaseMinutes: 30 }));
	await step('renew by w1', () => claimTask(ctx, { id: d, assignee: 'w1', leaseMinutes: 60, renew: true }));
	await step('takeover by w2 (force)', () =>
		claimTask(ctx, { id: d, assignee: 'w2', leaseMinutes: 30, force: true })
	);
	await step('refused: release as w1', () => releaseTask(ctx, { id: d, assignee: 'w1' }));
	await step('release as w2', () => releaseTask(ctx, { id: d, assignee: 'w2' }));
	await step('refused: release of a free task', () => releaseTask(ctx, { id: d }));
	await step('claim by w3, forced release', async () => {
		const claimed = await claimTask(ctx, { id: d, assignee: 'w3', leaseMinutes: 30 });
		const released = await releaseTask(ctx, { id: d, assignee: 'someone', force: true });
		return { events: [...claimed.events, ...released.events] };
	});
	await step('refused: claim of a closed task', () => claimTask(ctx, { id: b, assignee: 'w1', force: true }));
	await step('refused: invalid lease', () => claimTask(ctx, { id: d, assignee: 'w1', leaseMinutes: 0 }));

	await step('delete B (E becomes a root task, C blocked)', async () => {
		const plan = await planDelete(ctx, { selector: { kind: 'ids', ids: [b] } });
		return executeDelete(ctx, plan);
	});
	await step('delete A with its descendants (D links to it)', async () => {
		const plan = await planDelete(ctx, { selector: { kind: 'ids', ids: [a] }, cascade: true });
		return executeDelete(ctx, plan);
	});
	await step('delete a task that has comments', async () => {
		const added = await addComment(ctx, { id: d, text: 'kept until the end' });
		label('c3', added.comment.id);
		const plan = await planDelete(ctx, { selector: { kind: 'ids', ids: [d] } });
		const deleted = await executeDelete(ctx, plan);
		return { events: [...added.events, ...deleted.events] };
	});

	return { trace, names };
}

describe('the events the server raises are the events a local project raises', () => {
	let local: ReturnType<typeof createTestContext>;
	let remote: RemoteFixture;

	beforeAll(async () => {
		local = createTestContext();
		remote = await startRemoteFixture({ withSink: true });
	});

	afterAll(async () => {
		local.cleanup();
		await remote.stop();
	});

	it('runs the same scenario over a local backend and over a remote one and gets the same events, step by step', async () => {
		const clientCtx: TaskServiceContext = {
			...createTestContext().ctx,
			store: remote.backend,
			project: { id: 'b1b1b1b1', name: 'client', path: '/client' },
		};

		const onLocal = await scenario(local.ctx);
		const onRemote = await scenario(clientCtx);

		// The use cases of the client build the same events on their own (the CLI and the module hand them to a sink that raises none)...
		expect(onRemote.trace).toEqual(onLocal.trace);
		expect(onLocal.trace.length).toBeGreaterThan(50);
		// ...and the server raised exactly the same stream, in order, with ITS project in every payload.
		const raised = remote.server.sink.delivered;
		const expected = onLocal.trace.flatMap(entry => entry.events as Array<{ name: string }>);
		expect(normalize(raised, onRemote.names)).toEqual(expected);
		for (const event of raised) {
			expect(event.payload).toMatchObject({ taskProjectId: 'ab12cd34', taskProjectName: 'served' });
		}
		// The scenario really exercised the rules: refusals, no-ops and every kind of event.
		const names = new Set(expected.map(event => event.name));
		expect([...names].sort()).toEqual(
			[
				'onStatusChange',
				'onTaskAssigneeChanged',
				'onTaskCommentAdded',
				'onTaskCommentEdited',
				'onTaskCommentRemoved',
				'onTaskCreated',
				'onTaskDeleted',
				'onTaskLabelAdded',
				'onTaskLabelRemoved',
				'onTaskLinked',
				'onTaskMetaChanged',
				'onTaskParentChanged',
				'onTaskPriorityChanged',
				'onTaskTextChanged',
				'onTaskTypeChanged',
				'onTaskUnblocked',
				'onTaskUnlinked',
			].sort()
		);
		expect(onLocal.trace.filter(entry => entry.refused !== undefined).length).toBeGreaterThanOrEqual(10);
		// The keyed create: made once with its event, and the repeat is a duplicate (accepted, not refused) that raises nothing.
		for (const trace of [onLocal.trace, onRemote.trace]) {
			const keyed = trace.filter(
				entry => entry.step.includes('idempotency key') || entry.step.includes('same key')
			);
			expect(keyed).toHaveLength(2);
			expect(keyed.every(entry => entry.refused === undefined)).toBe(true);
			expect((keyed[0]!.events as unknown[]).length).toBe(1);
			expect(keyed[1]!.events).toEqual([]);
		}
	}, 30_000);
});

// With a project key and numbered tasks (D63), every per-task event carries `taskKey` next to `taskId`: the server builds it from its own
// storage and project key (OperationContext.projectKey), the use cases of a local project from ctx.project.key.
describe('taskKey in the events of a project with a key', () => {
	const seedNumbered = (ctx: TaskServiceContext): TaskServiceContext => {
		fs.writeFileSync(
			path.join(ctx.storage.dataDir, 'task-index.json'),
			JSON.stringify({ tasks: [], typesMirrored: true, nextNumber: 1 })
		);
		return { ...ctx, project: { ...ctx.project, key: 'TASK' } };
	};

	it('a keyed local project and the server of a keyed project raise the same events, taskKey included', async () => {
		const local = createTestContext();
		const remote = await startRemoteFixture({ withSink: true, wrap: seedNumbered });
		try {
			const onLocal = await scenario(seedNumbered(local.ctx));
			const names = (await scenario({ ...createTestContext().ctx, store: remote.backend })).names;

			const expected = onLocal.trace.flatMap(
				entry => entry.events as Array<{ name: string; payload: Record<string, unknown> }>
			);
			expect(expected.length).toBeGreaterThan(50);
			// Every event of the scenario is about a numbered task of a keyed local project: all carry the key, in the form KEY-n.
			for (const event of expected) {
				expect(event.payload['taskKey'], event.name).toMatch(/^TASK-\d+$/);
			}
			expect(normalize(remote.server.sink.delivered, names)).toEqual(expected);
			// What the server really sent fits the declared schemas (taskKey is a declared optional property; the schemas allow no other).
			for (const event of remote.server.sink.delivered) {
				const declared = queueEventDeclarations.find(entry => entry.name === event.name);
				expect(
					checkAgainstSchema(declared!.schema, JSON.parse(JSON.stringify(event.payload))),
					event.name
				).toEqual([]);
			}
		} finally {
			local.cleanup();
			await remote.stop();
		}
	}, 30_000);

	it('no key on the project: taskKey is the task id, always present', async () => {
		const local = createTestContext();
		try {
			const onLocal = await scenario(local.ctx);
			const events = onLocal.trace.flatMap(entry => entry.events as Array<{ payload: Record<string, unknown> }>);
			expect(events.length).toBeGreaterThan(50);
			for (const event of events) {
				expect(event.payload['taskKey'], String(event.payload['taskId'])).toBe(event.payload['taskId']);
			}
		} finally {
			local.cleanup();
		}
	}, 30_000);
});
