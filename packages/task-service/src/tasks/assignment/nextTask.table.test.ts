// The `next` column of the state table of docs/claude/priority-claim.md, one case per cell (the other columns: task-core
// TaskStore.assignment.test.ts).
import * as fs from 'node:fs';
import * as path from 'node:path';

import { nextTask } from './nextTask.js';
import { createTestContext, type TestContext } from '../../testing/testHelpers.js';

const NOW = new Date('2026-11-14T12:00:00.000Z');
const at = (minutes: number): string => new Date(NOW.getTime() + minutes * 60_000).toISOString();

describe('state table: next --as me', () => {
	let t: TestContext;
	let id: string;
	beforeEach(async () => {
		t = createTestContext({ defaults: { priority: 'medium', leaseMinutes: 30 } });
		id = (await t.ctx.store.create({ title: 'a', status: 'backlog' })).id;
	});
	afterEach(() => t.cleanup());

	const lease = (name: string, past = false) =>
		t.ctx.store.claim!(id, { claimedBy: name, now: at(past ? -60 : -1), leaseUntil: at(past ? -30 : 30) });
	const taken = async (): Promise<boolean> => (await nextTask(t.ctx, { claimedBy: 'me', now: NOW })).claim !== undefined;

	/** An index and task file as an older build left them: a claim apart from the responsible person. */
	const oldClaim = (): void => {
		const old = { assignee: 'boss', claimedBy: 'other', claimedAt: at(-1), leaseUntil: at(30) };
		const index = path.join(t.rootDir, 'data', 'task-index.json');
		const content = JSON.parse(fs.readFileSync(index, 'utf8')) as { tasks: object[] };
		Object.assign(content.tasks[0]!, old);
		fs.writeFileSync(index, JSON.stringify(content));
	};

	it.each<[string, () => unknown, boolean]>([
		['unassigned', () => undefined, true],
		['assigned to me without a lease', () => t.ctx.store.setAssignee!(id, 'me'), true],
		['assigned to someone else without a lease', () => t.ctx.store.setAssignee!(id, 'human'), false],
		['live lease of mine', () => lease('me'), false],
		['live lease of another', () => lease('other'), false],
		['expired lease of mine', () => lease('me', true), true],
		['expired lease of another', () => lease('other', true), true],
		['old claim data with a live lease', oldClaim, false],
	])('%s: taken = %s', async (_state, arrange, expected) => {
		await arrange();
		expect(await taken()).toBe(expected);
		if (expected) expect(await t.ctx.store.get(id)).toMatchObject({ assignee: 'me', claimUntil: at(30) });
	});
});
