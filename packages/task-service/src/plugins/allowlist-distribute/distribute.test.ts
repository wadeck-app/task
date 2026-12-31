// The wrapper as the commands use it, against the fake network that applies each message with the real actor use cases.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
	DistributedWriteRefusedError,
	encodeActorMessage,
	localHolderMachine,
	TaskClaimedError,
	TaskNotClaimedError,
	TaskReleaseRefusedError,
	UnsupportedByBackendError,
	WriteBlockedError,
	WriteOutcomeUnknownError,
	WriteSubmittedError,
	derivedTaskId,
	parseActorCommand,
} from '@wadeck-app/task-core';
import type { ClaimHolder } from '@wadeck-app/task-core';

import { setKey } from '@wadeck-app/project-sdk';

import { createBuiltinRegistry } from '../builtinPlugins.js';
import { describeError } from '../../describeError.js';
import { storageWarnings } from '../../storage/nodeState.js';
import { checkStorage } from '../../storage/storageCheck.js';
import { IdempotencyKeyReuseError } from '../../idempotency/idempotencyErrors.js';
import { migrateProjects } from '../../migrate/run/migrateProjects.js';
import { resolveProjectReference } from '../../projects/resolveProject.js';
import { addComment, editComment, removeComment } from '../../tasks/write/comments.js';
import { createTask } from '../../tasks/write/createTask.js';
import { executeDelete, planDelete } from '../../tasks/write/deleteTasks.js';
import { removeParent, setParent } from '../../tasks/relations/hierarchy.js';
import { linkTasks, unlinkTasks } from '../../tasks/relations/links.js';
import { setStatus } from '../../tasks/write/setStatus.js';
import { setTaskText } from '../../tasks/write/setTaskText.js';
import { withTaskKey } from '../../tasks/shared/taskKey.js';
import { syncConfig } from '../../tasks/settings/syncConfig.js';
import { clearTaskAssignee, setTaskAssignee } from '../../tasks/assignment/taskAssignee.js';
import { nextTask } from '../../tasks/assignment/nextTask.js';
import { claimTask, releaseTask } from '../../tasks/assignment/taskClaim.js';
import { addLabel, removeLabel, setMeta, setType, unsetMeta, unsetType } from '../../tasks/write/taskFields.js';
import { clearTaskPriority, setTaskPriority } from '../../tasks/assignment/taskPriority.js';
import { DISTRIBUTED, createDistributionSandbox } from '../../testing/distributionSandbox.js';
import type { DistributionSandbox } from '../../testing/distributionSandbox.js';

let box: DistributionSandbox;
beforeEach(async () => {
	box = createDistributionSandbox();
	await box.project('demo', DISTRIBUTED);
});
afterEach(async () => box.cleanup());

const operations = (): string[] => box.network.sent.map(m => parseActorCommand(m.command)!.operation);

describe('writes go through distribution, reads stay on the wrapped storage', () => {
	it('a create is one message, answers the task made on this node and publishes nothing here', async () => {
		const ctx = box.open('demo');
		const created = await createTask(ctx, { title: 'first', priority: 'high', requester: 'ada' });
		expect(created.task.id).toBe(derivedTaskId('message-0001'));
		expect(created.task.priority).toBe('high');
		expect(created.events).toEqual([]);
		expect(operations()).toEqual(['create']);
		expect((await ctx.store.list()).map(t => t.title)).toEqual(['first']);
		expect(operations()).toEqual(['create']);
		expect(ctx.takeReceipts!()).toEqual([
			{ operationId: 'message-0001', appliedOn: ['alpha'], deferredOn: [], ignoredOn: [] },
		]);
	});

	it('every write of a command is one message, and each answers what is now stored', async () => {
		const ctx = box.open('demo');
		const a = (await createTask(ctx, { title: 'a' })).task.id;
		const b = (await createTask(ctx, { title: 'b' })).task.id;
		const results = [
			await setStatus(ctx, { id: a, status: 'in-progress' }),
			await setTaskText(ctx, { id: a, title: 'a2', description: 'body' }),
			await setType(ctx, { id: a, type: 'bug' }),
			await unsetType(ctx, { id: a }),
			await addLabel(ctx, { id: a, label: 'x' }),
			await removeLabel(ctx, { id: a, label: 'x' }),
			await setMeta(ctx, { id: a, key: 'k', value: 'v' }),
			await unsetMeta(ctx, { id: a, key: 'k' }),
			await setParent(ctx, { id: a, parent: b }),
			await removeParent(ctx, { id: a }),
			await linkTasks(ctx, { id: a, type: 'blockedBy', target: b }),
			await unlinkTasks(ctx, { id: a, type: 'blockedBy', target: b }),
			await setTaskPriority(ctx, { id: a, priority: 'low' }),
			await clearTaskPriority(ctx, { id: a }),
			await setTaskAssignee(ctx, { id: a, assignee: 'w' }),
			await clearTaskAssignee(ctx, { id: a }),
		];
		expect(results.flatMap(r => r.events)).toEqual([]);
		const comment = await addComment(ctx, { id: a, text: 'hello' });
		expect((await editComment(ctx, { id: a, commentId: comment.comment.id, text: 'hi' })).comment.text).toBe('hi');
		expect((await removeComment(ctx, { id: a, commentId: comment.comment.id })).comment.text).toBe('hi');
		const deleted = await executeDelete(ctx, await planDelete(ctx, { selector: { kind: 'ids', ids: [a, b] } }));
		expect(deleted).toEqual({ deletedCount: 2, events: [] });
		expect(await ctx.store.list()).toEqual([]);
		expect(operations()).toEqual([
			'create',
			'create',
			'updateStatus',
			'setText',
			'setType',
			'clearType',
			'addLabel',
			'removeLabel',
			'setMeta',
			'removeMeta',
			'setParent',
			'removeParent',
			'addLink',
			'removeLink',
			'setPriority',
			'clearPriority',
			'setAssignee',
			'clearAssignee',
			'addComment',
			'editComment',
			'removeComment',
			'deleteTasks',
		]);
	});

	it('an assignment carries the assignee read when proposing', async () => {
		const ctx = box.open('demo');
		const id = (await createTask(ctx, { title: 'a' })).task.id;
		await setTaskAssignee(ctx, { id, assignee: 'w' });
		expect(JSON.parse(box.network.sent.at(-1)!.stdin)).toEqual({ id, assignee: 'w', expected: '' });
	});

	it('a repeated keyed create answers the first task', async () => {
		const ctx = box.open('demo');
		const first = await createTask(ctx, { title: 'once' }, { idempotencyKey: 'key-12345678' });
		const again = await createTask(ctx, { title: 'once' }, { idempotencyKey: 'key-12345678' });
		expect([first.duplicate, again.duplicate, again.task.id]).toEqual([false, true, first.task.id]);
		expect(await ctx.store.list()).toHaveLength(1);
	});
});

describe('a project with a key', () => {
	it('takes KEY-n as a reference and names tasks KEY-n, as the actor does', async () => {
		await setKey(path.join(box.env['XDG_CONFIG_HOME']!, 'project'), 'demo', 'TASK');
		const ctx = box.open('demo');
		const { task } = await createTask(ctx, { title: 'keyed' });
		expect(withTaskKey(ctx, await ctx.store.get(task.id)).taskKey).toBe('TASK-1');
		await setStatus(ctx, { id: 'task-1', status: 'done' });
		expect(JSON.parse(box.network.sent.at(-1)!.stdin)).toEqual({ id: task.id, status: 'done' });
		expect((await ctx.store.get(task.id)).status).toBe('done');
	});
});

describe('no success without proof', () => {
	async function one(): Promise<string> {
		return (await createTask(box.open('demo'), { title: 'a' })).task.id;
	}

	it.each([
		['blocked', [{ machine: 'alpha', state: 'blocked', reason: 'lock' }], WriteBlockedError],
		['unreachable', [{ machine: 'alpha', state: 'unreachable' }], WriteOutcomeUnknownError],
		[
			'refused everywhere',
			[{ machine: 'alpha', state: 'refused', reason: 'closed' }],
			DistributedWriteRefusedError,
		],
		[
			'applied elsewhere while this node does not show it',
			[{ machine: 'beta', state: 'applied' }],
			WriteOutcomeUnknownError,
		],
		[
			'ignored by this node',
			[
				{ machine: 'alpha', state: 'ignored' },
				{ machine: 'beta', state: 'applied' },
			],
			WriteOutcomeUnknownError,
		],
	])('%s: the command fails', async (_name, answer, type) => {
		const id = await one();
		box.network.answer = answer;
		await expect(setStatus(box.open('demo'), { id, status: 'done' })).rejects.toThrow(type);
	});

	it('ignored by this node names the registration as the fix', async () => {
		const id = await one();
		box.network.answer = [
			{ machine: 'alpha', state: 'ignored' },
			{ machine: 'beta', state: 'applied' },
		];
		const error = await setStatus(box.open('demo'), { id, status: 'done' }).catch((e: unknown) => e);
		expect(describeError(error)).toMatchObject({
			kind: 'outcome-unknown',
			hint: expect.stringContaining('project add'),
		});
	});

	it('a refusal of the actor is the reason of the failure', async () => {
		const id = await one();
		const ctx = box.open('demo');
		box.network.answer = [{ machine: 'alpha', state: 'refused', reason: 'closed' }];
		await expect(ctx.store.setType(id, 'bug')).rejects.toThrow(/^refused: closed/);
	});

	it('not waiting: SUBMITTED with the id, never a success', async () => {
		const id = await one();
		const seen: string[] = [];
		const ctx = box.open('demo', { wait: false, onSubmitted: s => seen.push(s) });
		const error = await setStatus(ctx, { id, status: 'done' }).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(WriteSubmittedError);
		expect((error as WriteSubmittedError).operationId).toBe('message-0002');
		expect(seen).toEqual(['message-0002']);
		expect((await ctx.store.get(id)).status).toBe('backlog');
		expect(ctx.takeReceipts!()).toEqual([]);
	});

	it('sleepers are deferred and never blocking', async () => {
		const id = await one();
		box.network.others = [{ machine: 'beta', state: 'pending-delivered-on-wake' }];
		const ctx = box.open('demo');
		await setStatus(ctx, { id, status: 'done' });
		expect(ctx.takeReceipts!()[0]!.deferredOn).toEqual(['beta']);
	});
});

describe('what cannot be distributed', () => {
	it('declares no imposedStamps (every stamp is refused) and deleting a missing task sends nothing', async () => {
		const ctx = box.open('demo');
		expect(ctx.store.capabilities.imposedStamps).toBe(false);
		expect(await ctx.store.deleteTask('nope0000')).toBe(false);
		expect(box.network.sent).toEqual([]);
	});

	it('expected revisions are refused before anything is sent', async () => {
		const ctx = box.open('demo');
		const id = (await createTask(ctx, { title: 'a' })).task.id;
		await expect(ctx.store.updateStatus(id, 'done', { expectedRevision: 'r' })).rejects.toThrow(
			UnsupportedByBackendError
		);
		expect(operations()).toEqual(['create']);
	});

	it('an application is written on the wrapped storage and never sent again', async () => {
		const ctx = box.open('demo', { delivery: 'application' });
		const created = await createTask(ctx, { title: 'applied here' });
		expect(created.events.map(e => e.name)).toEqual(['onTaskCreated']);
		expect(box.network.sent).toEqual([]);
		await ctx.dispose!();
	});

	it.each([
		[
			'a storage without imposedStamps',
			'{ type: github, options: { repo: o/r, tokenEnv: T, statusMap: { todo: { state: open }, done: { state: closed, reason: completed } } } }',
			/imposedStamps/,
		],
		[
			'migrating',
			'{ type: migrating, options: { current: { type: local }, new: { type: local } } }',
			/cannot be nested/,
		],
		['itself', '{ type: allowlist-distribute, options: { storage: { type: local } } }', /cannot be nested/],
	])('wrapping %s is refused at open', async (_name, inner, message) => {
		box.writeConfig(
			'demo',
			`storage:\n    type: allowlist-distribute\n    options:\n        storage: ${inner}\nstatuses:\n- todo\n- { name: done, terminal: true }\n`
		);
		expect(() => box.open('demo')).toThrow(message);
	});

	it('the wrapped storage is required', () => {
		box.writeConfig('demo', 'storage:\n    type: allowlist-distribute\n');
		expect(() => box.open('demo')).toThrow(/options\.storage/);
	});

	it('task migrate with a distributed side is refused with the fix', async () => {
		await box.project('plain');
		const side = (name: string) => resolveProjectReference(name, box.env);
		await expect(migrateProjects({ from: side('demo'), to: side('plain'), env: box.env } as never)).rejects.toThrow(
			/allowlist-distribute/
		);
	});
});

describe('claim, release and next', () => {
	const task = async (title = 'a'): Promise<string> => (await createTask(box.open('demo'), { title })).task.id;
	/** Another worker whose message is ordered before the next one of this node. */
	const earlier = (run: (ctx: ReturnType<DistributionSandbox['open']>) => Promise<unknown>): void => {
		box.network.beforeApply = async () => {
			box.network.beforeApply = undefined;
			await run(box.open('demo', { delivery: 'application' }));
		};
	};
	const gone = (): ClaimHolder => ({ ...localHolderMachine(), pid: 2_000_000_000 });

	it('claim, renew and release are one message each and answer what this node shows', async () => {
		const id = await task();
		const ctx = box.open('demo');
		const claimed = await claimTask(ctx, { id, claimedBy: 'w1' });
		expect([claimed.outcome, claimed.task.assignee, claimed.events]).toEqual(['claimed', 'w1', []]);
		expect((await claimTask(ctx, { id, claimedBy: 'w1', renew: true })).outcome).toBe('renewed');
		const taken = await claimTask(ctx, { id, claimedBy: 'w2', force: true });
		expect([taken.outcome, taken.previousAssignee]).toEqual(['takeover', 'w1']);
		expect((await releaseTask(ctx, { id, claimedBy: 'w2' })).previousAssignee).toBe('w2');
		expect(operations()).toEqual(['create', 'claim', 'claim', 'claim', 'release']);
		expect(ctx.takeReceipts!()).toHaveLength(4);
	});

	it('what this node already knows refuses without sending', async () => {
		const id = await task();
		const ctx = box.open('demo');
		await claimTask(ctx, { id, claimedBy: 'w1' });
		await expect(claimTask(ctx, { id, claimedBy: 'w2' })).rejects.toThrow(TaskClaimedError);
		await expect(releaseTask(ctx, { id, claimedBy: 'w2' })).rejects.toThrow(TaskReleaseRefusedError);
		await expect(releaseTask(ctx, { id: await task('free') })).rejects.toThrow(TaskNotClaimedError);
		expect(operations()).toEqual(['create', 'claim', 'create']);
	});

	it('a claim ordered before this one wins: TaskClaimedError, and no divergence is recorded', async () => {
		const id = await task();
		const ctx = box.open('demo');
		earlier(other => claimTask(other, { id, claimedBy: 'first' }));
		const error = await claimTask(ctx, { id, claimedBy: 'second' }).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(TaskClaimedError);
		expect((error as TaskClaimedError).holder).toBe('first');
		expect(ctx.takeReceipts!()).toEqual([]);
		expect(storageWarnings(box.open('demo'))).toEqual([]);
	});

	it('next goes to the following candidate after a lost race', async () => {
		const first = await task('one');
		const second = await task('two');
		earlier(other => claimTask(other, { id: first, claimedBy: 'other' }));
		const result = await nextTask(box.open('demo'), { claimedBy: 'me' });
		expect([result.claim?.task.id, result.lost]).toEqual([second, 1]);
	});

	it('a release does not free a claim that got in between', async () => {
		const id = await task();
		const ctx = box.open('demo');
		await claimTask(ctx, { id, claimedBy: 'w1' });
		earlier(other => claimTask(other, { id, claimedBy: 'w2', force: true }));
		await expect(releaseTask(ctx, { id, claimedBy: 'w1' })).rejects.toThrow(TaskReleaseRefusedError);
		expect((await ctx.store.get(id)).assignee).toBe('w2');
	});

	it('not waiting is never a success', async () => {
		const id = await task();
		const ctx = box.open('demo', { wait: false });
		await expect(claimTask(ctx, { id, claimedBy: 'w' })).rejects.toThrow(WriteSubmittedError);
		await expect(nextTask(ctx, { claimedBy: 'w' })).rejects.toThrow(WriteSubmittedError);
		expect((await ctx.store.get(id)).assignee).toBeUndefined();
	});

	it('applied elsewhere while this node does not show the claim: unknown', async () => {
		const id = await task();
		box.network.answer = [{ machine: 'beta', state: 'applied' }];
		await expect(claimTask(box.open('demo'), { id, claimedBy: 'w' })).rejects.toThrow(WriteOutcomeUnknownError);
	});

	it('a gone holder of this machine is judged by the sender and named in the message', async () => {
		const id = await task();
		const ctx = box.open('demo');
		await claimTask(ctx, { id, claimedBy: 'w1', holder: gone() });
		const taken = await claimTask(ctx, {
			id,
			claimedBy: 'w2',
			holder: { ...localHolderMachine(), pid: process.pid },
		});
		expect([taken.outcome, taken.previousAssignee]).toEqual(['takeover', 'w1']);
		expect(taken.takeoverReason).toContain('2000000000');
		expect(JSON.parse(box.network.sent.at(-1)!.stdin)).toMatchObject({ goneHolderPid: 2_000_000_000 });
	});

	it('a live holder is not named: the lease decides', async () => {
		const id = await task();
		const ctx = box.open('demo');
		const here = { ...localHolderMachine(), pid: process.pid };
		await claimTask(ctx, { id, claimedBy: 'w1', holder: here });
		await claimTask(ctx, { id, claimedBy: 'w2', holder: here, force: true });
		expect(JSON.parse(box.network.sent.at(-1)!.stdin)).not.toHaveProperty('goneHolderPid');
	});
});

describe('config sync and the mismatch warning', () => {
	const statuses = 'statuses: [open, closed]\n';

	it('another config on the applying node is applied, recorded and warned until aligned', async () => {
		await createTask(box.open('demo'), { title: 'a' });
		const ctx = box.open('demo');
		expect(storageWarnings(ctx)).toEqual([]);
		// The sender has one more type than this node had when it wrote the message.
		const config = fs.readFileSync(box.configFile('demo'), 'utf8');
		box.writeConfig('demo', `${config}types: [bug]\n`);
		const sender = box.open('demo');
		box.writeConfig('demo', config);
		await createTask(sender, { title: 'b' });
		const [warning] = storageWarnings(box.open('demo'));
		expect(warning).toMatchObject({ status: 'warn', name: 'config-mismatch' });
		expect(warning!.fix).toContain('task config sync');
		const check = await checkStorage({
			...resolveProjectReference('demo', box.env),
			project: { name: 'demo' },
			env: box.env,
			registry: createBuiltinRegistry({ distributionClient: box.network }),
		});
		expect(check.lines.map(l => l.name)).toContain('config-mismatch');
		box.writeConfig('demo', `${config}types: [bug]\n`);
		expect(storageWarnings(box.open('demo'))).toEqual([]);
	});

	it('sync sends the shareable keys only and the node takes them, keeping every other byte, with a backup', async () => {
		const header = `# mine\n${DISTRIBUTED}`;
		box.writeConfig('demo', `${header}${statuses}types: [bug]\n`);
		const sender = box.open('demo');
		// This node drifted: other statuses.
		box.writeConfig('demo', `${header}statuses: [open]\n# note\npriorities: [p1]\n`);
		await syncConfig(sender);
		expect(JSON.parse(box.network.sent[0]!.stdin)).toEqual({
			statuses: '["open","closed"]',
			types: '["bug"]',
		});
		expect(fs.readFileSync(box.configFile('demo'), 'utf8')).toBe(
			`${header}statuses:\n  - open\n  - closed\n# note\ntypes:\n  - bug\n`
		);
		expect(fs.readFileSync(`${box.configFile('demo')}.before-sync`, 'utf8')).toBe(
			`${header}statuses: [open]\n# note\npriorities: [p1]\n`
		);
	});

	it('a sync that would leave tasks with an unknown status is refused and recorded as a divergence', async () => {
		box.writeConfig('demo', `${DISTRIBUTED}${statuses}`);
		const sender = box.open('demo');
		box.writeConfig('demo', DISTRIBUTED);
		// Only the applying node has it: it arrives after the sender checked its own tasks.
		box.network.beforeApply = async () => {
			box.network.beforeApply = undefined;
			await createTask(box.open('demo', { delivery: 'application' }), { title: 'in backlog' });
		};
		await expect(syncConfig(sender)).rejects.toThrow(/backlog/);
		expect(fs.readFileSync(box.configFile('demo'), 'utf8')).toBe(DISTRIBUTED);
		const warning = storageWarnings(box.open('demo')).find(l => l.name === 'divergence');
		expect(warning!.text).toContain('refused on this machine; if other machines accepted it, they now differ');
	});

	it('a config this node cannot load is refused and recorded: a redelivery would end the same', async () => {
		box.writeConfig('demo', DISTRIBUTED);
		const config = { priorities: ['p1'], defaults: { priority: 'nope' } };
		const message = encodeActorMessage('syncConfig', { config }, 'demo', '0123456789ab');
		const answer = await box.network.submit(message, { wait: true });
		expect(answer).toMatchObject({ machines: [{ state: 'refused', reason: expect.stringContaining('nope') }] });
		expect(fs.readFileSync(box.configFile('demo'), 'utf8')).toBe(DISTRIBUTED);
		expect(storageWarnings(box.open('demo')).map(l => l.name)).toContain('divergence');
	});

	it('a project whose storage sends nothing says it is unsupported', async () => {
		await box.project('plain');
		await expect(syncConfig(box.open('plain'))).rejects.toThrow(UnsupportedByBackendError);
	});
});

describe('this machine, when the daemon names it', () => {
	it('applied here: a success even when a later write already changed the value', async () => {
		const ctx = box.open('demo');
		const id = (await createTask(ctx, { title: 'a' })).task.id;
		const later = box.open('demo', { delivery: 'application' });
		box.network.afterApply = async () => void (await setStatus(later, { id, status: 'in-progress' }));
		await expect(setStatus(box.open('demo'), { id, status: 'done' })).rejects.toThrow(WriteOutcomeUnknownError);
		box.network.self = true;
		box.network.afterApply = async () => void (await setStatus(later, { id, status: 'backlog' }));
		await expect(setStatus(box.open('demo'), { id, status: 'done' })).resolves.toBeDefined();
	});

	it('applied here but the task is not there: nothing to answer, unknown', async () => {
		box.network.answer = [{ machine: 'alpha', state: 'applied', self: true }];
		await expect(createTask(box.open('demo'), { title: 'a' })).rejects.toThrow(WriteOutcomeUnknownError);
	});
});

describe('queue warnings and storage check', () => {
	const stopped = { name: 'queue', status: 'warn' as const, text: 'BLOCKED on op-7', fix: 'retry' };

	it('commands of a distributed project get the queue warnings, a local one none', async () => {
		box.network.queues = [stopped];
		const ctx = box.open('demo');
		await ctx.store.list();
		expect(await ctx.liveWarnings!()).toEqual([stopped]);
		await box.project('plain');
		const plain = box.open('plain');
		await plain.store.list();
		expect(await plain.liveWarnings!()).toEqual([]);
	});

	it('storage check shows the client and the queue', async () => {
		box.network.queues = [stopped];
		const check = await checkStorage({
			...resolveProjectReference('demo', box.env),
			project: { name: 'demo' },
			env: box.env,
			registry: createBuiltinRegistry({ distributionClient: box.network }),
		});
		expect(check.lines.map(l => l.name)).toEqual(expect.arrayContaining(['client', 'queue']));
	});
});

describe('warnings of the delivering layer', () => {
	const WARNING = 'beta would not allow this message yet: run machine batch-allow';
	const notice = { kind: 'distribution', text: WARNING };

	it('are notices of the context, once, and leave the outcome as it is', async () => {
		box.network.warnings = [WARNING];
		const ctx = box.open('demo');
		const id = (await createTask(ctx, { title: 'a' })).task.id;
		await setStatus(ctx, { id, status: 'done' });
		await syncConfig(ctx);
		expect(ctx.takeNotices!()).toEqual([notice]);
		expect(ctx.takeNotices!()).toEqual([]);
		expect(ctx.takeReceipts!().map(r => r.appliedOn)).toEqual([['alpha'], ['alpha'], ['alpha']]);
	});

	it('go to the host as they come when it listens, and are then no notice', async () => {
		box.network.warnings = [WARNING];
		const told: string[] = [];
		const ctx = box.open('demo', { onWarning: w => told.push(w) });
		await createTask(ctx, { title: 'a' });
		await createTask(ctx, { title: 'b' });
		expect(told).toEqual([WARNING]);
		expect(ctx.takeNotices!()).toEqual([]);
	});

	it('are kept when the write is not waited for or blocked', async () => {
		box.network.warnings = [WARNING];
		const unwaited = box.open('demo', { wait: false });
		await expect(createTask(unwaited, { title: 'a' })).rejects.toThrow(WriteSubmittedError);
		expect(unwaited.takeNotices!()).toEqual([notice]);
		box.network.answer = [{ machine: 'beta', state: 'blocked', reason: 'not allowed' }];
		const blocked = box.open('demo');
		await expect(createTask(blocked, { title: 'b' })).rejects.toThrow(WriteBlockedError);
		expect(blocked.takeNotices!()).toEqual([notice]);
	});
});

describe('leased and unleased assignment', () => {
	it('a lease with expected is refused with the fix, and nothing is sent', async () => {
		const id = (await createTask(box.open('demo'), { title: 'a' })).task.id;
		await expect(claimTask(box.open('demo'), { id, claimedBy: 'w1', expected: null })).rejects.toMatchObject({
			hint: expect.stringContaining('--force'),
		});
		expect(operations()).toEqual(['create']);
	});

	it('an unleased set or unset over a live lease is refused by the sender; expected and force pass as setAssignee / release', async () => {
		const id = (await createTask(box.open('demo'), { title: 'a' })).task.id;
		const ctx = box.open('demo');
		await claimTask(ctx, { id, claimedBy: 'w1' });
		await expect(setTaskAssignee(ctx, { id, assignee: 'bob' })).rejects.toThrow(TaskClaimedError);
		await expect(clearTaskAssignee(ctx, { id })).rejects.toThrow(TaskClaimedError);
		await setTaskAssignee(ctx, { id, assignee: 'bob', force: true });
		expect((await ctx.store.get(id)).claimUntil).toBeUndefined();
		await claimTask(ctx, { id, claimedBy: 'w1' });
		await clearTaskAssignee(ctx, { id, expected: 'w1' });
		expect((await ctx.store.get(id)).assignee).toBeUndefined();
		expect(operations()).toEqual(['create', 'claim', 'setAssignee', 'claim', 'release']);
	});
});

describe('what this node would refuse is never sent', () => {
	const task = async (title: string): Promise<string> => (await createTask(box.open('demo'), { title })).task.id;

	it('refuses with the error of the local storage, sends nothing and records nothing', async () => {
		const a = await task('a');
		const b = await task('b');
		const c = await task('c');
		const ctx = box.open('demo');
		await setStatus(ctx, { id: a, status: 'done' });
		await setParent(ctx, { id: b, parent: a });
		await linkTasks(ctx, { id: a, type: 'blockedBy', target: b });
		await linkTasks(ctx, { id: a, type: 'duplicateOf', target: b });
		const sent = box.network.sent.length;
		const refused: [() => Promise<unknown>, string][] = [
			[() => setStatus(ctx, { id: a, status: 'done' }), 'already in status "done"'],
			[() => setParent(ctx, { id: a, parent: a }), 'cannot be its own parent'],
			[() => setParent(ctx, { id: a, parent: b }), 'would create a cycle'],
			[() => removeParent(ctx, { id: c }), 'has no parent'],
			[() => linkTasks(ctx, { id: a, type: 'blockedBy', target: a }), 'cannot be linked to itself'],
			[() => linkTasks(ctx, { id: a, type: 'blockedBy', target: b }), 'is already blockedBy'],
			[() => linkTasks(ctx, { id: a, type: 'duplicateOf', target: c }), 'task unlink'],
			[() => linkTasks(ctx, { id: b, type: 'blockedBy', target: a }), 'would create a cycle'],
			[() => unlinkTasks(ctx, { id: c, type: 'blockedBy', target: a }), 'is not blockedBy'],
		];
		for (const [run, message] of refused) await expect(run()).rejects.toThrow(message);
		await expect(ctx.store.addComment(a, 'x', { author: 'n'.repeat(101) })).rejects.toThrow(/author/);
		expect(box.network.sent).toHaveLength(sent);
		expect(storageWarnings(box.open('demo'))).toEqual([]);
	});

	it('a keyed create with other content than the first is refused before sending', async () => {
		const ctx = box.open('demo');
		await createTask(ctx, { title: 'once' }, { idempotencyKey: 'key-12345678' });
		await expect(createTask(ctx, { title: 'other' }, { idempotencyKey: 'key-12345678' })).rejects.toThrow(
			IdempotencyKeyReuseError
		);
		expect(operations()).toEqual(['create']);
	});

	it('a config sync that would orphan a task of this node is refused before sending', async () => {
		await task('in backlog');
		box.writeConfig('demo', `${DISTRIBUTED}statuses: [open, closed]\n`);
		await expect(syncConfig(box.open('demo'))).rejects.toThrow(/status backlog/);
		expect(operations()).toEqual(['create']);
		expect(storageWarnings(box.open('demo')).map(l => l.name)).not.toContain('divergence');
	});
});

describe('a refusal on the applying node', () => {
	const task = async (title: string): Promise<string> => (await createTask(box.open('demo'), { title })).task.id;
	/** Another write ordered before the next one of this node. */
	const earlier = (run: (ctx: ReturnType<DistributionSandbox['open']>) => Promise<unknown>): void => {
		box.network.beforeApply = async () => {
			box.network.beforeApply = undefined;
			await run(box.open('demo', { delivery: 'application' }));
		};
	};
	const warnings = (): string[] => storageWarnings(box.open('demo')).map(l => l.name);

	it('whose effect already holds here is no divergence', async () => {
		const a = await task('a');
		const b = await task('b');
		const ctx = box.open('demo');
		earlier(other => setStatus(other, { id: a, status: 'done' }));
		await expect(setStatus(ctx, { id: a, status: 'done' })).rejects.toThrow('already in status');
		earlier(other => linkTasks(other, { id: a, type: 'blockedBy', target: b }));
		await expect(linkTasks(ctx, { id: a, type: 'blockedBy', target: b })).rejects.toThrow('already blockedBy');
		earlier(other => unlinkTasks(other, { id: a, type: 'blockedBy', target: b }));
		await expect(unlinkTasks(ctx, { id: a, type: 'blockedBy', target: b })).rejects.toThrow('is not blockedBy');
		expect(warnings()).toEqual([]);
	});

	it('whose effect does not hold here is one, with a fix that says how to clear it', async () => {
		const a = await task('a');
		const b = await task('b');
		earlier(other => linkTasks(other, { id: b, type: 'blockedBy', target: a }));
		await expect(linkTasks(box.open('demo'), { id: a, type: 'blockedBy', target: b })).rejects.toThrow('cycle');
		const [line] = storageWarnings(box.open('demo'));
		expect(line).toMatchObject({ name: 'divergence' });
		expect(line!.fix).toContain('No command clears it');
		expect(line!.fix).toContain('distribution-state.json');
	});
});
