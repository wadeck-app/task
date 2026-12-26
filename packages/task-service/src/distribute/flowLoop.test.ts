import { createTestContext, type TestContext } from '../testing/testHelpers.js';
import { applyResults, type ResultDeps } from './applyResults.js';
import type { SubmitOutcome } from './distributeSubmit.js';
import { assignTask, type AssignDeps } from './assignTask.js';
import { decodeResult, encodeRequest, MAX_DOCUMENT_BYTES, type FlowRequest } from './flowDocuments.js';
import { createMachineWire, type MachineExec } from './machineWire.js';

// Copies of the examples of agent-fleet docs/flow-request-format.md (v1, 861d8e70): the contract with flow, never a shared package.
const SPEC_REQUEST: FlowRequest = {
	v: 1,
	kind: 'flow-request',
	requestId: 'k4b48rqg',
	flow: 'sandbox-claude-3plus2',
	project: 'todo',
	params: { title: 'Fix the login test', description: '...' },
	requester: 'task-owner',
	ref: { kind: 'task', id: 'k4b48rqg', key: 'TASK-39' },
	createdAt: '2026-12-25T11:00:00Z',
};
const specResult = (over: Record<string, unknown> = {}): string =>
	JSON.stringify({
		v: 1,
		kind: 'flow-result',
		requestId: 'k4b48rqg',
		status: 'completed',
		comment: 'Run 9rsvv4cu completed in 163 s.',
		executionId: '9rsvv4cu',
		outputs: { report: 'start=... end=...' },
		ref: { kind: 'task', id: 'k4b48rqg', key: 'TASK-39' },
		by: 'mac-m2',
		finishedAt: '2026-12-25T11:03:00Z',
		...over,
	});

/** An in-memory `machine`: send fills a sent list (or answers `waiting`), inbox serves what the test puts in it. */
function fakeMachine(): {
	exec: MachineExec;
	sent: { args: string[]; stdin: string }[];
	inbox: { id: string; peer: string; payload: string }[];
	acked: string[];
	failAck: { value: boolean };
	delivery: { status: 'acked' | 'waiting' };
} {
	const state = {
		sent: [] as { args: string[]; stdin: string }[],
		inbox: [] as { id: string; peer: string; payload: string }[],
		acked: [] as string[],
		failAck: { value: false },
		delivery: { status: 'acked' as 'acked' | 'waiting' },
	};
	const exec: MachineExec = (args, stdin) => {
		if (args[0] === 'send') {
			state.sent.push({ args, stdin: stdin ?? '' });
			return Promise.resolve({ exitCode: state.delivery.status === 'acked' ? 0 : 1, stderr: '', stdout: JSON.stringify({ id: 'm1', status: state.delivery.status }) });
		}
		if (args[1] === 'ack') {
			if (state.failAck.value) return Promise.resolve({ exitCode: 1, stdout: '', stderr: 'disk full' });
			state.acked.push(args[2]!);
			state.inbox = state.inbox.filter(m => m.id !== args[2]);
			return Promise.resolve({ exitCode: 0, stdout: '', stderr: '' });
		}
		const messages = state.inbox.map(m => ({ id: m.id, peer: m.peer, topic: 'flow-result', payloadBase64: Buffer.from(m.payload).toString('base64') }));
		return Promise.resolve({ exitCode: 0, stdout: JSON.stringify({ messages }), stderr: '' });
	};
	return Object.assign(state, { exec });
}

// The network side of assign: flow's choice and the replicated claim, both faked and recorded.
function fakeDeps(over: Partial<AssignDeps> = {}): AssignDeps & { claims: Array<{ project: string; task: string; claimant: string }> } {
	const claims: Array<{ project: string; task: string; claimant: string }> = [];
	return {
		claims,
		select: async () => ({ kind: 'worker', worker: 'chosen-by-flow', asleep: false }),
		claim: async input => {
			claims.push(input);
			return { id: 'cmd-1', state: 'done', index: 7 };
		},
		...over,
	};
}

// The replicated write of a result, faked and recorded.
function fakeResultDeps(outcome: SubmitOutcome = { id: 'r1', state: 'done', index: 9 }): ResultDeps & { submitted: unknown[] } {
	const submitted: unknown[] = [];
	return {
		submitted,
		submit: async input => {
			submitted.push(input);
			return outcome;
		},
	};
}

describe('task <-> flow worker loop on the coordinator side', () => {
	let t: TestContext;
	beforeEach(() => {
		t = createTestContext();
	});
	afterEach(() => t.cleanup());

	const assign = async (m: ReturnType<typeof fakeMachine>, extra: { params?: string[]; to?: string } = {}, deps: AssignDeps = fakeDeps()) => {
		const task = await t.ctx.store.create({ title: 'Fix the login test', description: 'details', status: 'backlog' });
		const result = await assignTask(t.ctx, createMachineWire(m.exec), {
			id: task.id,
			to: extra.to ?? 'mac-m2',
			flow: 'sandbox-claude-3plus2',
			project: 'todo',
			requester: 'task-owner',
			now: new Date('2026-12-25T11:00:00Z'),
			...extra,
		}, deps);
		return { task, result };
	};

	it('encodes a task as the flow request of the spec, on stdin, keyed by the task id', async () => {
		const m = fakeMachine();
		const { task, result } = await assign(m);
		expect(result.request).toMatchObject({
			v: 1,
			kind: 'flow-request',
			requestId: task.id,
			flow: 'sandbox-claude-3plus2',
			project: 'todo',
			params: { title: 'Fix the login test', description: 'details' },
			requester: 'task-owner',
			ref: { kind: 'task', id: task.id },
			createdAt: '2026-12-25T11:00:00.000Z',
		});
		expect(Object.keys(result.request).sort()).toEqual(Object.keys(SPEC_REQUEST).sort());
		expect(m.sent[0]?.args).toEqual(['send', 'mac-m2', 'flow-request', '--stdin', '--key', task.id, '--json']);
		expect(JSON.parse(m.sent[0]!.stdin)).toEqual(result.request);
		// the coordinator keeps a comment, nothing else changes
		expect((await t.ctx.store.get(task.id)).comments?.[0]?.text).toContain('Sent to mac-m2: flow sandbox-claude-3plus2');
		expect((await t.ctx.store.get(task.id)).status).toBe('backlog');
	});

	it('claims the task for the worker through the log BEFORE sending, with the project name and the task id', async () => {
		const m = fakeMachine();
		const deps = fakeDeps();
		const { task } = await assign(m, {}, deps);
		expect(deps.claims).toEqual([{ project: t.ctx.project.name, task: task.id, claimant: 'mac-m2' }]);
		expect(m.sent).toHaveLength(1);
	});

	it('without --to, flow picks the worker: the claim and the send go to it', async () => {
		const m = fakeMachine();
		const deps = fakeDeps();
		const task = await t.ctx.store.create({ title: 'x', status: 'backlog' });
		const result = await assignTask(t.ctx, createMachineWire(m.exec), { id: task.id, flow: 'f', project: 'p', requester: 'r', now: new Date() }, deps);
		expect(result.worker).toBe('chosen-by-flow');
		expect(deps.claims[0]?.claimant).toBe('chosen-by-flow');
		expect(m.sent[0]?.args[1]).toBe('chosen-by-flow');
	});

	it('a pending selection sends and claims nothing, and says why', async () => {
		const m = fakeMachine();
		const deps = fakeDeps({ select: async () => ({ kind: 'pending', reason: 'no registered worker can run f in p' }) });
		const task = await t.ctx.store.create({ title: 'x', status: 'backlog' });
		await expect(
			assignTask(t.ctx, createMachineWire(m.exec), { id: task.id, flow: 'f', project: 'p', requester: 'r', now: new Date() }, deps)
		).rejects.toThrow(/no registered worker can run f in p/);
		expect(deps.claims).toEqual([]);
		expect(m.sent).toEqual([]);
	});

	it('a refused claim (another claimant is ahead in the log) sends nothing', async () => {
		const m = fakeMachine();
		const deps = fakeDeps({ claim: async () => ({ id: 'c', state: 'done', refused: 'task x is already claimed by alice' }) });
		await expect(assign(m, {}, deps)).rejects.toThrow(/already claimed by alice/);
		expect(m.sent).toEqual([]);
	});

	it('a pending claim sends nothing and names the command to check', async () => {
		const m = fakeMachine();
		const deps = fakeDeps({ claim: async () => ({ id: 'cmd-9', state: 'pending' }) });
		await expect(assign(m, {}, deps)).rejects.toThrow(/cmd-9/);
		expect(m.sent).toEqual([]);
	});

	it('--param replaces the default params and substitutes the task fields', async () => {
		const { task, result } = await assign(fakeMachine(), { params: ['issue={title}', 'ref={id}', 'fixed=x=y'] });
		expect(result.request.params).toEqual({ issue: 'Fix the login test', ref: task.id, fixed: 'x=y' });
	});

	it('refuses a malformed --param before anything is sent', async () => {
		const m = fakeMachine();
		await expect(assign(m, { params: ['nope'] })).rejects.toThrow(/not name=value/);
		expect(m.sent).toEqual([]);
	});

	it('a queued send is reported, with a comment saying the network keeps it', async () => {
		const m = fakeMachine();
		m.delivery.status = 'waiting';
		const { task, result } = await assign(m);
		expect(result.receipt.status).toBe('queued');
		expect((await t.ctx.store.get(task.id)).comments?.[0]?.text).toContain('queued by the network');
	});

	it('refuses a request over 16 KiB, nothing is sent', async () => {
		const m = fakeMachine();
		const task = await t.ctx.store.create({ title: 't', description: 'x'.repeat(MAX_DOCUMENT_BYTES), status: 'backlog' });
		await expect(
			assignTask(t.ctx, createMachineWire(m.exec), { id: task.id, to: 'p', flow: 'f', project: 'x', requester: 'r', now: new Date() }, fakeDeps())
		).rejects.toThrow(/over the 16384 bytes/);
		expect(m.sent).toEqual([]);
	});

	it('rejects a request with an invalid requestId or requester', () => {
		expect(() => encodeRequest({ ...SPEC_REQUEST, requestId: 'a b' })).toThrow(/requestId/);
		expect(() => encodeRequest({ ...SPEC_REQUEST, requester: 'x'.repeat(81) })).toThrow(/requester/);
		expect(encodeRequest(SPEC_REQUEST)).toContain('"flow-request"');
	});

	it('submits a result as the replicated `result` command for its task, THEN acknowledges', async () => {
		const m = fakeMachine();
		const { task } = await assign(m);
		m.inbox.push({ id: 'i1', peer: 'mac-m2', payload: specResult({ requestId: task.id, ref: { kind: 'task', id: task.id } }) });
		const deps = fakeResultDeps();
		const done = await applyResults(t.ctx, createMachineWire(m.exec), deps);
		expect(done.outcomes).toMatchObject([{ kind: 'applied', status: 'completed', queued: false }]);
		expect(deps.submitted).toEqual([
			{
				project: t.ctx.project.name,
				task: task.id,
				outcome: 'completed',
				worker: 'mac-m2',
				comment: 'Run 9rsvv4cu completed in 163 s.',
				executionId: '9rsvv4cu',
			},
		]);
		expect(m.acked).toEqual(['i1']);
		// nothing is written locally: the comment comes from the apply of the log, on every node
		expect((await t.ctx.store.get(task.id)).comments?.some(c => c.author === 'flow@mac-m2')).toBeFalsy();
	});

	it('a refused result stays in the inbox, a queued one is acknowledged', async () => {
		const m = fakeMachine();
		const { task } = await assign(m);
		const ref = { kind: 'task', id: task.id };
		m.inbox.push({ id: 'i1', peer: 'w', payload: specResult({ ref }) });
		const refused = await applyResults(t.ctx, createMachineWire(m.exec), fakeResultDeps({ id: 'c', state: 'done', refused: 'unknown outcome' }));
		expect(refused.outcomes).toMatchObject([{ kind: 'failed', error: expect.stringContaining('unknown outcome') }]);
		expect(m.inbox).toHaveLength(1);
		const queued = await applyResults(t.ctx, createMachineWire(m.exec), fakeResultDeps({ id: 'c2', state: 'pending' }));
		expect(queued.outcomes).toMatchObject([{ kind: 'applied', queued: true }]);
		expect(m.inbox).toHaveLength(0);
	});

	it('a crash between the submission and the ack leaves the message in the inbox (never lost)', async () => {
		const m = fakeMachine();
		const { task } = await assign(m);
		m.inbox.push({ id: 'i1', peer: 'w', payload: specResult({ ref: { kind: 'task', id: task.id } }) });
		m.failAck.value = true;
		const first = await applyResults(t.ctx, createMachineWire(m.exec), fakeResultDeps());
		expect(first.outcomes).toMatchObject([{ kind: 'failed', messageId: 'i1' }]);
		expect(m.inbox).toHaveLength(1);
		m.failAck.value = false;
		expect((await applyResults(t.ctx, createMachineWire(m.exec), fakeResultDeps())).outcomes).toMatchObject([{ kind: 'applied' }]);
		expect(m.inbox).toHaveLength(0);
	});

	it('leaves in the inbox, with the reason, a result of another project, of no task, malformed, or of an unknown task', async () => {
		const m = fakeMachine();
		t.ctx.project.id = 'this-project';
		m.inbox.push(
			{ id: 'a', peer: 'w', payload: specResult({ ref: { kind: 'task', id: 'zzzzzzzz', project: 'another-project' } }) },
			{ id: 'b', peer: 'w', payload: specResult({ ref: undefined }) },
			{ id: 'c', peer: 'w', payload: '{"v":2}' },
			{ id: 'd', peer: 'w', payload: specResult({ ref: { kind: 'task', id: 'zzzzzzzz' } }) }
		);
		const done = await applyResults(t.ctx, createMachineWire(m.exec), fakeResultDeps());
		expect(done.outcomes.map(o => o.kind)).toEqual(['skipped', 'skipped', 'failed', 'failed']);
		expect(done.outcomes[0]).toMatchObject({ reason: expect.stringContaining('task results -p another-project') });
		expect(done.outcomes[2]).toMatchObject({ error: expect.stringContaining('version 2'), hint: expect.stringContaining('machine inbox ack') });
		expect(m.acked).toEqual([]);
		expect(m.inbox).toHaveLength(4);
	});
});

describe('flow result decoding (spec examples)', () => {
	it('reads the spec result and every status', () => {
		expect(decodeResult(specResult())).toMatchObject({ status: 'completed', by: 'mac-m2', executionId: '9rsvv4cu' });
		for (const status of ['failed', 'cancelled', 'refused']) expect(decodeResult(specResult({ status })).status).toBe(status);
	});
	it('refuses an unknown version, kind or status by name', () => {
		expect(() => decodeResult(specResult({ v: 2 }))).toThrow(/version 2/);
		expect(() => decodeResult(specResult({ kind: 'flow-request' }))).toThrow(/kind "flow-request"/);
		expect(() => decodeResult(specResult({ status: 'weird' }))).toThrow(/status "weird"/);
		expect(() => decodeResult(specResult({ outputs: { a: 1 } }))).toThrow(/strings only/);
	});
});
