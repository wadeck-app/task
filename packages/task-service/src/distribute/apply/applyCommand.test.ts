import { createTestContext, type TestContext } from '../../testing/testHelpers.js';
import { APPLY_SCHEMA, ApplyError, applyCommand, derivedTaskId, type ApplyEntry } from './applyCommand.js';

const env = (over: Partial<ApplyEntry> = {}): ApplyEntry => ({
	entryId: 'prop-0001',
	at: '2026-12-25T10:00:00.000Z',
	actor: 'machine-a',
	self: 'machine-b',
	...over,
});

describe('applyCommand', () => {
	let t: TestContext;
	beforeEach(() => {
		t = createTestContext();
	});
	afterEach(() => t.cleanup());

	it('derives the same 8-character id from the proposal on every node', () => {
		expect(derivedTaskId('prop-0001')).toBe(derivedTaskId('prop-0001'));
		expect(derivedTaskId('prop-0001')).toMatch(/^[a-z0-9]{8}$/);
		expect(derivedTaskId('prop-0001')).not.toBe(derivedTaskId('prop-0002'));
	});

	it('new creates the derived task, once: a re-run writes nothing', async () => {
		const input = { op: 'new', schema: APPLY_SCHEMA, args: {}, body: { title: 'Do it', description: 'more' } };
		const first = await applyCommand(t.ctx, env(), input);
		expect(first.alreadyApplied).toBe(false);
		expect(first.taskId).toBe(derivedTaskId('prop-0001'));
		const second = await applyCommand(t.ctx, env(), input);
		expect(second).toMatchObject({ alreadyApplied: true, taskId: first.taskId, events: [] });
		expect((await t.ctx.store.list()).length).toBe(1);
	});

	it('raises events only on the node that proposed the entry', async () => {
		const other = await applyCommand(t.ctx, env({ entryId: 'p1' }), { op: 'new', schema: 1, args: {}, body: { title: 'a' } });
		expect(other.events).toEqual([]);
		const own = await applyCommand(t.ctx, env({ entryId: 'p2', self: 'machine-a' }), { op: 'new', schema: 1, args: {}, body: { title: 'b' } });
		expect(own.events.map(e => e.name)).toEqual(['onTaskCreated']);
	});

	it('claim: the first claimant wins (a name carried in the command), a re-run is a no-op, another claimant is refused', async () => {
		const { taskId } = await applyCommand(t.ctx, env(), { op: 'new', schema: 1, args: {}, body: { title: 'a' } });
		const claim = (actor: string) =>
			applyCommand(t.ctx, env({ actor, entryId: `c-${actor}` }), { op: 'claim', schema: 1, args: { task: taskId, claimant: actor } });
		const first = await claim('machine-a');
		expect(first.alreadyApplied).toBe(false);
		const stored = await t.ctx.store.findByPrefix(taskId);
		expect(stored.assignee).toBe('machine-a');
		// The lease starts at the entry's instant, never at the system clock.
		expect(stored.claimedAt).toBe('2026-12-25T10:00:00.000Z');
		expect((await claim('machine-a')).alreadyApplied).toBe(true);
		await expect(claim('machine-c')).rejects.toThrow(/already claimed by machine-a/);
	});

	it('refuses an unknown schema loudly with the fix', async () => {
		const error = await applyCommand(t.ctx, env(), { op: 'new', schema: 2, args: {}, body: { title: 'a' } }).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(ApplyError);
		expect((error as ApplyError).message).toMatch(/unknown apply schema 2/);
		expect((error as ApplyError).hint).toMatch(/Update task on this node/);
		expect((await t.ctx.store.list()).length).toBe(0);
	});

	it('refuses an unknown operation, an unknown body field and a missing task', async () => {
		await expect(applyCommand(t.ctx, env(), { op: 'delete', schema: 1, args: {} })).rejects.toThrow(/unknown operation "delete"/);
		await expect(applyCommand(t.ctx, env(), { op: 'new', schema: 1, args: {}, body: { title: 'a', status: 'done' } })).rejects.toThrow(/unknown field "status"/);
		await expect(applyCommand(t.ctx, env(), { op: 'claim', schema: 1, args: {} })).rejects.toThrow(/needs --task/);
		await expect(applyCommand(t.ctx, env(), { op: 'claim', schema: 1, args: { task: 'abcd1234' } })).rejects.toThrow(/needs --claimant/);
	});
});

describe('how an entry that is not applied ends', () => {
	let t: TestContext;
	beforeEach(() => {
		t = createTestContext();
	});
	afterEach(() => t.cleanup());

	const outcomeOf = async (input: Parameters<typeof applyCommand>[2]): Promise<string | undefined> => {
		const error = await applyCommand(t.ctx, env(), input).catch((e: unknown) => e);
		return error instanceof ApplyError ? error.outcome : undefined;
	};

	it('an unknown schema or operation is unsupported, a losing claim or a bad body is refused', async () => {
		expect(await outcomeOf({ op: 'new', schema: 9, args: {}, body: { title: 'a' } })).toBe('unsupported');
		expect(await outcomeOf({ op: 'delete', schema: 1, args: {} })).toBe('unsupported');
		expect(await outcomeOf({ op: 'new', schema: 1, args: {}, body: { nope: 'x' } })).toBe('refused');
		const { taskId } = await applyCommand(t.ctx, env(), { op: 'new', schema: 1, args: {}, body: { title: 'a' } });
		await applyCommand(t.ctx, env({ entryId: 'c1' }), { op: 'claim', schema: 1, args: { task: taskId, claimant: 'one' } });
		expect(await outcomeOf({ op: 'claim', schema: 1, args: { task: taskId, claimant: 'two' } })).toBe('refused');
	});
});
