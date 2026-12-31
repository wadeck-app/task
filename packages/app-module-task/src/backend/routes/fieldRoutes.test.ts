import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { EventSink } from '@wadeck-app/task-service';

import { seedLease } from '../testing/leaseSeed.js';
import { setup, STATUSES_YML, type Harness } from '../testing/routeHarness.js';

// Priority and assignee (with its optional lease): POST /tasks/:id/{priority,assignee}, the new facts of GET /tasks/:id and the filters of GET /tasks.
let h: Harness;
let project: string;
let projectDir: string;
let id: string;

async function createTask(description: string): Promise<string> {
	const created = await h.call('POST /tasks', { query: { project }, body: { description } });
	return created.body['task'].id as string;
}

beforeEach(async () => {
	h = setup();
	project = await h.world.createProject('alpha', { configYml: STATUSES_YML });
	projectDir = h.world.dirOf(project);
	id = await createTask('first task');
	h.sink.events.length = 0;
});
afterEach(() => h.world.cleanup());

const env = () => ({ taskProjectId: project, taskProjectName: 'alpha', taskProjectPath: projectDir });
const query = (extra: Record<string, unknown> = {}) => ({ project, ...extra });
const post = (route: string, body: unknown, extra: Record<string, unknown> = {}, taskIdValue = id) =>
	h.call(route, { params: { id: taskIdValue }, query: query(extra), body });
// A lease can only be taken by a worker (CLI): the module never takes one, so tests seed it through the service.
const lease = async (claimedBy: string, leaseMinutes = 30, taskIdValue = id) => {
	await seedLease(project, taskIdValue, claimedBy, leaseMinutes);
};
const detail = async () => (await h.call('GET /tasks/:id', { params: { id }, query: query() })).body;

describe('route table', () => {
	it('registers the two routes and no claim or release route', () => {
		for (const route of ['POST /tasks/:id/priority', 'POST /tasks/:id/assignee']) {
			expect(h.routes.has(route), route).toBe(true);
		}
		expect(h.routes.has('POST /tasks/:id/claim')).toBe(false);
		expect(h.routes.has('POST /tasks/:id/release')).toBe(false);
	});
});

describe('POST /tasks/:id/priority', () => {
	it('sets the priority, emits onTaskPriorityChanged and answers like the other mutations (no revision)', async () => {
		const answer = await post('POST /tasks/:id/priority', { priority: 'high' });

		expect(answer.status).toBe(200);
		expect(answer.body['task']).toMatchObject({ id, priority: 'high' });
		expect(answer.body['task']).not.toHaveProperty('revision');
		expect(answer.body['undelivered']).toEqual([]);
		expect(answer.body['undeliveredText']).toBeNull();
		expect(h.sink.events).toEqual([
			{ name: 'onTaskPriorityChanged', payload: { taskId: id, taskKey: id, newPriority: 'high', ...env() } },
		]);
	});

	it('an empty priority clears it: the project default applies again, and the event says what was dropped', async () => {
		await post('POST /tasks/:id/priority', { priority: 'urgent' });
		h.sink.events.length = 0;

		const answer = await post('POST /tasks/:id/priority', { priority: '' });

		expect(answer.status).toBe(200);
		expect(answer.body['task']).not.toHaveProperty('priority');
		expect(h.sink.events).toEqual([
			{ name: 'onTaskPriorityChanged', payload: { taskId: id, taskKey: id, oldPriority: 'urgent', ...env() } },
		]);
	});

	it('the same priority emits nothing', async () => {
		await post('POST /tasks/:id/priority', { priority: 'low' });
		h.sink.events.length = 0;

		expect((await post('POST /tasks/:id/priority', { priority: 'low' })).status).toBe(200);
		expect(h.sink.events).toEqual([]);
	});

	it('an unknown priority is a 400 that lists the valid ones; inlineErrors makes it data for the view', async () => {
		const plain = await post('POST /tasks/:id/priority', { priority: 'huge' });
		expect(plain.status).toBe(400);
		expect(JSON.stringify(plain.body)).toContain('urgent');

		const inline = await post('POST /tasks/:id/priority', { priority: 'huge' }, { inlineErrors: 'true' });
		expect(inline.status).toBe(200);
		expect(inline.body).toMatchObject({ failed: true, httpStatus: 400 });
		expect(inline.body['errorText']).toContain('huge');
		expect(h.sink.events).toEqual([]);
	});

	it('refuses a body without a priority string, with the usage', async () => {
		const answer = await post('POST /tasks/:id/priority', { prio: 'high' });
		expect(answer.status).toBe(400);
		expect(answer.body['error']).toContain('priority must be a string');
		expect(answer.body['hint']).toContain('"priority"');
	});

	it('reports the events the queue did not get: the priority is saved', async () => {
		const unreachable: EventSink = { deliver: () => Promise.resolve({ delivered: false, reason: 'exit 3' }) };
		const failing = setup(unreachable);
		try {
			const dir = await failing.world.createProject('beta');
			const created = await failing.call('POST /tasks', { query: { project: dir }, body: { description: 'a' } });
			const taskId = created.body['task'].id as string;

			const answer = await failing.call('POST /tasks/:id/priority', {
				params: { id: taskId },
				query: { project: dir },
				body: { priority: 'high' },
			});

			expect(answer.status).toBe(200);
			expect(answer.body['undelivered']).toMatchObject([{ event: 'onTaskPriorityChanged', reason: 'exit 3' }]);
			expect(answer.body['undeliveredText']).toContain('onTaskPriorityChanged');
		} finally {
			failing.world.cleanup();
		}
	});
});

describe('POST /tasks/:id/assignee', () => {
	it('sets then clears the assignee; each change emits onTaskAssigneeChanged and carries no revision', async () => {
		const set = await post('POST /tasks/:id/assignee', { assignee: 'alice' });
		expect(set.status).toBe(200);
		expect(set.body['task']).toMatchObject({ id, assignee: 'alice' });
		expect(set.body['task']).not.toHaveProperty('revision');

		const cleared = await post('POST /tasks/:id/assignee', { assignee: '' });
		expect(cleared.status).toBe(200);
		expect(cleared.body['task']).not.toHaveProperty('assignee');
		expect(h.sink.events).toEqual([
			{ name: 'onTaskAssigneeChanged', payload: { taskId: id, taskKey: id, newAssignee: 'alice', ...env() } },
			{ name: 'onTaskAssigneeChanged', payload: { taskId: id, taskKey: id, oldAssignee: 'alice', ...env() } },
		]);
	});

	it('refuses a name with a line break, inline errors included', async () => {
		const answer = await post('POST /tasks/:id/assignee', { assignee: 'a\nb' }, { inlineErrors: 'true' });
		expect(answer.body).toMatchObject({ failed: true, httpStatus: 400 });
		expect(h.sink.events).toEqual([]);
	});
});

describe('POST /tasks/:id/assignee over a lease', () => {
	it('is a 409 for another name: the page is told to Take over or Release, never a CLI flag', async () => {
		await lease('w1');
		h.sink.events.length = 0;

		const answer = await post('POST /tasks/:id/assignee', { assignee: 'bob' }, { formErrors: 'true' });

		expect(answer.status).toBe(409);
		expect(answer.body['message']).toContain('"w1" holds this task');
		expect(answer.body['message']).toContain('Use "Take over" or "Release"');
		expect(answer.body['message']).not.toContain('--');
		expect((await detail())['assignee']).toBe('w1');
		expect(h.sink.events).toEqual([]);
	});

	it('force takes the task over and ends the lease', async () => {
		await lease('w1');

		const answer = await post('POST /tasks/:id/assignee', { assignee: 'bob', force: true });

		expect(answer.status).toBe(200);
		expect(answer.body['task']).toMatchObject({ assignee: 'bob' });
		expect(answer.body['task']).not.toHaveProperty('claimUntil');
		expect(answer.body['task']).not.toHaveProperty('revision');
	});

	it('the same name drops the lease without force: a person never holds one', async () => {
		await lease('w1');

		const answer = await post('POST /tasks/:id/assignee', { assignee: 'w1' });

		expect(answer.status).toBe(200);
		expect(answer.body['task']).not.toHaveProperty('claimUntil');
	});

	it('an empty name with expected = the holder releases it', async () => {
		await lease('w1');

		const answer = await post('POST /tasks/:id/assignee', { assignee: '', expected: 'w1' });

		expect(answer.status).toBe(200);
		expect(answer.body['task']).not.toHaveProperty('assignee');
		expect(answer.body['task']).not.toHaveProperty('claimUntil');
	});

	it('an empty name with neither expected nor force does not release a live lease', async () => {
		await lease('w1');

		expect((await post('POST /tasks/:id/assignee', { assignee: '' })).status).toBe(409);
		expect((await detail())['assignee']).toBe('w1');
	});

	it('a release naming someone who no longer holds the task says the page was out of date', async () => {
		await lease('w1');

		const answer = await post('POST /tasks/:id/assignee', { assignee: '', expected: 'old' }, { formErrors: 'true' });

		expect(answer.status).toBe(409);
		expect(answer.body['message']).toContain('out of date');
		expect(answer.body['message']).not.toContain('--');
		expect((await detail())['assignee']).toBe('w1');
	});

	it.each([
		['a force of text', { assignee: 'bob', force: 'yes' }, 'force must be true or false'],
		['an expected number', { assignee: 'bob', expected: 3 }, 'expected must be a string'],
		['expected null on a release', { assignee: '', expected: null }, 'expected must be a string'],
	])('refuses %s', async (_label, body, message) => {
		const answer = await post('POST /tasks/:id/assignee', body);
		expect(answer.status).toBe(400);
		expect(answer.body['error']).toContain(message);
	});
});

describe('GET /tasks/:id: what the page binds', () => {
	it('a task with nothing set has the project default priority (flagged), the options with tones, and no assignee', async () => {
		const body = await detail();

		expect(body).toMatchObject({
			priority: 'medium',
			priorityIsDefault: true,
			priorityTone: 'neutral',
			supportsPriority: true,
			assignee: '',
			hasAssignee: false,
			noAssignee: true,
			claimUntil: null,
			leaseExpired: null,
			leaseText: null,
			leaseHeld: false,
			leaseOpen: true,
		});
		for (const gone of ['claimedBy', 'claimedAt', 'leaseUntil', 'leaseOptions', 'supportsClaim']) {
			expect(body).not.toHaveProperty(gone);
		}
		// None first (an empty value clears), then the project's priorities highest first: the first is danger, the second warning.
		expect(body['priorityOptions']).toEqual([
			{ value: '', label: 'None (default: medium)', tone: 'neutral' },
			{ value: 'urgent', label: 'urgent', tone: 'danger' },
			{ value: 'high', label: 'high', tone: 'warning' },
			{ value: 'medium', label: 'medium', tone: 'neutral' },
			{ value: 'low', label: 'low', tone: 'neutral' },
		]);
		expect(body['forms']).toMatchObject({
			priority: { priority: '' },
			assignee: { assignee: '' },
			takeOver: { assignee: '', force: true },
			release: { assignee: '' },
		});
	});

	it('a stored priority is the effective one and the picker value; a live lease says who, until when and how long is left', async () => {
		await post('POST /tasks/:id/priority', { priority: 'urgent' });
		await lease('w1', 90);

		const body = await detail();

		expect(body).toMatchObject({
			priority: 'urgent',
			priorityIsDefault: false,
			priorityTone: 'danger',
			assignee: 'w1',
			hasAssignee: true,
			leaseExpired: false,
			leaseHeld: true,
			leaseOpen: false,
		});
		expect(body['leaseText']).toMatch(/^held until .* UTC, 1 h (2\d|30) min left$/);
		expect(body['takeOverText']).toContain('"w1"');
		expect(body['forms'].priority.priority).toBe('urgent');
		expect(body['forms'].release).toMatchObject({ assignee: '', expected: 'w1' });
		expect(body['forms'].takeOver.assignee).toBe('');
		// Still no revision anywhere in the detail.
		expect(JSON.stringify(body)).not.toContain('revision');
	});
});

describe('GET /tasks: columns and filters', () => {
	let second: string;
	let third: string;
	beforeEach(async () => {
		second = await createTask('second task');
		third = await createTask('third task');
		await post('POST /tasks/:id/priority', { priority: 'urgent' }, {}, second);
		await lease('w1', 30, second);
		await post('POST /tasks/:id/assignee', { assignee: 'w2' }, {}, third);
		h.sink.events.length = 0;
	});

	const list = async (extra: Record<string, unknown> = {}) => h.call('GET /tasks', { query: query(extra) });
	const ids = (answer: { body: Record<string, any> }) =>
		(answer.body['tasks'] as Array<{ id: string }>).map(t => t.id);

	it('every row has the effective priority, its text, the assignee ("" when nobody) and the lease text', async () => {
		const rows = (await list()).body['tasks'] as Array<Record<string, unknown>>;
		const byId = new Map(rows.map(row => [row['id'], row]));

		expect(byId.get(id)).toMatchObject({
			priority: 'medium',
			priorityText: 'medium (default)',
			priorityIsDefault: true,
			assignee: '',
			leaseText: '',
		});
		expect(byId.get(second)).toMatchObject({
			priority: 'urgent',
			priorityText: 'urgent',
			priorityIsDefault: false,
			assignee: 'w1',
		});
		expect(String(byId.get(second)!['leaseText'])).toMatch(/^held until .* UTC, (2\d|30) min left$/);
		// An assignee set by hand is no lease: no text, never an invented one.
		expect(byId.get(third)).toMatchObject({ assignee: 'w2', leaseText: '' });
		for (const row of rows) expect(row).not.toHaveProperty('revision');
	});

	it('?priority=a,b keeps the tasks with one of these EFFECTIVE priorities', async () => {
		expect(ids(await list({ priority: 'urgent' }))).toEqual([second]);
		expect(ids(await list({ priority: 'medium' })).sort()).toEqual([id, third].sort());
		expect(ids(await list({ priority: 'urgent,medium' })).sort()).toEqual([id, second, third].sort());
	});

	it('?assignee=<name>, ?unassigned=true and ?available=true', async () => {
		expect(ids(await list({ assignee: 'w2' }))).toEqual([third]);
		expect(ids(await list({ unassigned: 'true' }))).toEqual([id]);
		// No live lease and nobody responsible: w2 is responsible for the third, w1 has a live lease on the second.
		expect(ids(await list({ available: 'true' }))).toEqual([id]);
		expect(ids(await list({ available: 'true', as: 'w2' })).sort()).toEqual([id, third].sort());
	});

	it('?actionable=true is what task next would offer; ?as=<name> keeps the tasks that worker holds; rows carry assignee and blockedBy', async () => {
		const anonymous = await list({ actionable: 'true' });
		const asMe = await list({ actionable: 'true', as: 'w1' });

		expect(anonymous.status).toBe(200);
		expect(ids(anonymous)).toEqual([id]);
		expect(ids(asMe)).toEqual([second, id]);
		const rows = asMe.body['tasks'] as Array<Record<string, unknown>>;
		expect(rows.find(row => row['id'] === second)).toMatchObject({ assignee: 'w1', blockedBy: [] });
		expect(rows.find(row => row['id'] === id)).toMatchObject({ blockedBy: [] });
		expect(rows.find(row => row['id'] === id)).toMatchObject({ assignee: '' });
	});

	it('?open=true lists every non-terminal task, held ones included', async () => {
		const answer = await list({ open: 'true' });

		expect(ids(answer).sort()).toEqual([id, second, third].sort());
		const rows = answer.body['tasks'] as Array<Record<string, unknown>>;
		expect(rows.find(row => row['id'] === third)).toMatchObject({ assignee: 'w2' });
		expect(rows.find(row => row['id'] === second)).toMatchObject({ assignee: 'w1' });
	});

	it('the views refuse what contradicts them (a 400 with a hint), never ignore it', async () => {
		for (const [extra, word] of [
			[{ actionable: 'true', open: 'true' }, 'cannot be combined'],
			[{ actionable: 'true', available: 'true' }, 'available'],
			[{ open: 'true', assignee: 'w1' }, 'assignee'],
			[{ actionable: 'true', showAll: 'true' }, 'showAll'],
			[{ as: 'w1' }, 'only goes with actionable'],
			[{ open: 'true', as: 'w1' }, 'only goes with actionable'],
			[{ actionable: 'true', as: ' ' }, 'blank'],
			[{ actionable: 'maybe' }, 'actionable'],
		] as const) {
			const answer = await list(extra);
			expect(answer.status, JSON.stringify(extra)).toBe(400);
			expect(String(answer.body['error']), JSON.stringify(extra)).toContain(word);
			expect(answer.body['hint'], JSON.stringify(extra)).toBeTruthy();
		}
		const all = await h.call('GET /tasks', { query: { allProjects: 'true', actionable: 'true' } });
		expect(all.status).toBe(400);
		expect(String(all.body['error'])).toContain('actionable');
	});

	it('?order=priority-then-oldest puts the most urgent first', async () => {
		const answer = await list({ order: 'priority-then-oldest' });
		expect(answer.status).toBe(200);
		expect(ids(answer)[0]).toBe(second);
	});

	it('an unknown priority, order or a blank assignee is a 400 with the service hint; two exclusive filters too', async () => {
		const priority = await list({ priority: 'huge' });
		expect(priority.status).toBe(400);
		expect(JSON.stringify(priority.body)).toContain('urgent');

		const order = await list({ order: 'nope' });
		expect(order.status).toBe(400);
		expect(order.body['hint']).toBeTruthy();

		const both = await list({ assignee: 'w2', unassigned: 'true' });
		expect(both.status).toBe(400);
		expect(String(both.body['error'])).toContain('cannot be combined');
	});

	it('an empty entry of the priority list and a flag that is not true/false are 400s', async () => {
		expect((await list({ priority: 'urgent,,high' })).status).toBe(400);
		expect((await list({ unassigned: 'maybe' })).status).toBe(400);
	});

	it('an empty value is no filter (a cleared field of a view)', async () => {
		expect(ids(await list({ priority: '', assignee: '', order: '' })).sort()).toEqual([id, second, third].sort());
	});

	it('the filters cannot narrow the all-projects list: a 400 naming the filter, never silently ignored', async () => {
		const answer = await h.call('GET /tasks', { query: { allProjects: 'true', priority: 'urgent' } });
		expect(answer.status).toBe(400);
		expect(String(answer.body['error'])).toContain('priority');
		expect(String(answer.body['error'])).toContain('allProjects');
	});

	it('the all-projects list without a filter still works', async () => {
		const answer = await h.call('GET /tasks', { query: { allProjects: 'true' } });
		expect(answer.status).toBe(200);
	});
});
