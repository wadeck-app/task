import { describe, expect, it } from 'vitest';

import type { TaskBackend } from '../backend/TaskBackend';
import { UnsupportedByBackendError } from '../backend/backendErrors';
import { OPERATION_CATALOGUE } from './catalogue';
import type { OperationName } from './catalogue';
import { runOperation } from './runOperation';

const stamp = { id: 'operation-1', at: '2027-01-01T10:00:00.000Z' };
const revision = { expectedRevision: 'r1' };
const bytes = [{ name: 'a.png', mimeType: 'image/png', bytes: new Uint8Array([1]) }];

/** operation -> [input, port method, arguments the port receives] */
const CASES: Record<Exclude<OperationName, 'capabilities' | 'projectSettings'>, [object, string, unknown[]]> = {
	list: [{}, 'list', []],
	listPage: [{ limit: 2 }, 'listPage', [{ limit: 2 }]],
	get: [{ id: 'a' }, 'get', ['a']],
	getMany: [{ ids: ['a', 'b'] }, 'getMany', [['a', 'b']]],
	findByPrefix: [{ prefix: 'a' }, 'findByPrefix', ['a']],
	resolve: [{ prefix: 'a' }, 'resolve', ['a']],
	listLabels: [{}, 'listLabels', []],
	getLinks: [{ id: 'a' }, 'getLinks', ['a']],
	getLinksLenient: [{ id: 'a' }, 'getLinksLenient', ['a']],
	getOpenBlockers: [{ id: 'a', terminalStatuses: [] }, 'getOpenBlockers', ['a', expect.any(Function)]],
	getUnblockedBy: [{ blockerId: 'a', terminalStatuses: [] }, 'getUnblockedBy', ['a', expect.any(Function)]],
	getChildren: [{ id: 'a' }, 'getChildren', ['a']],
	getTree: [{ id: 'a' }, 'getTree', ['a']],
	getForest: [{ parentId: 'a' }, 'getForest', [{ parentId: 'a' }]],
	getDescendants: [{ id: 'a' }, 'getDescendants', ['a']],
	getFullTree: [{ id: 'a' }, 'getFullTree', ['a']],
	getAncestors: [{ id: 'a' }, 'getAncestors', ['a']],
	prepare: [{ priority: true }, 'prepare', [{ priority: true }]],
	create: [{ title: 't', status: 's' }, 'create', [{ title: 't', status: 's' }, { stamp }]],
	updateStatus: [{ id: 'a', status: 's', ...revision }, 'updateStatus', ['a', 's', { ...revision, stamp }]],
	setText: [{ id: 'a', title: 't' }, 'setText', ['a', { title: 't' }, { stamp }]],
	setType: [{ id: 'a', type: 'bug' }, 'setType', ['a', 'bug', { stamp }]],
	clearType: [{ id: 'a' }, 'clearType', ['a', { stamp }]],
	addLabel: [{ id: 'a', label: 'x' }, 'addLabel', ['a', 'x', { stamp }]],
	removeLabel: [{ id: 'a', label: 'x' }, 'removeLabel', ['a', 'x', { stamp }]],
	setMeta: [{ id: 'a', key: 'k', value: 'v' }, 'setMeta', ['a', 'k', 'v', { stamp }]],
	removeMeta: [{ id: 'a', key: 'k' }, 'removeMeta', ['a', 'k', { stamp }]],
	setParent: [{ id: 'a', parentId: 'p' }, 'setParent', ['a', 'p', { stamp }]],
	removeParent: [{ id: 'a' }, 'removeParent', ['a', { stamp }]],
	addLink: [{ id: 'a', type: 'blockedBy', targetId: 'b' }, 'addLink', ['a', 'blockedBy', 'b', { stamp }]],
	removeLink: [{ id: 'a', type: 'blockedBy', targetId: 'b' }, 'removeLink', ['a', 'blockedBy', 'b', { stamp }]],
	addComment: [
		{ id: 'a', text: 'hi', author: 'ada', attachments: bytes },
		'addComment',
		['a', 'hi', { author: 'ada', attachments: bytes, stamp }],
	],
	editComment: [{ id: 'a', commentId: 'c', text: 'hi' }, 'editComment', ['a', 'c', 'hi', { stamp }]],
	removeComment: [{ id: 'a', commentId: 'c' }, 'removeComment', ['a', 'c', { stamp }]],
	setPriority: [{ id: 'a', priority: 'high' }, 'setPriority', ['a', 'high', { stamp }]],
	clearPriority: [{ id: 'a' }, 'clearPriority', ['a', { stamp }]],
	setAssignee: [{ id: 'a', assignee: 'w', expected: null }, 'setAssignee', ['a', 'w', { expected: null, stamp }]],
	clearAssignee: [{ id: 'a' }, 'clearAssignee', ['a', { stamp }]],
	claim: [
		{ id: 'a', claimedBy: 'w', now: 'n', leaseUntil: 'l' },
		'claim',
		['a', { claimedBy: 'w', now: 'n', leaseUntil: 'l', stamp }],
	],
	release: [{ id: 'a', force: true }, 'release', ['a', { force: true, stamp }]],
	addAttachments: [{ id: 'a', attachments: bytes }, 'addAttachments', ['a', bytes, { stamp }]],
	deleteTasks: [{ ids: ['a', 'b'] }, 'deleteTasks', [['a', 'b'], { stamp }]],
	syncLabels: [{ dryRun: true }, 'syncLabels', [{ dryRun: true }]],
	syncConfig: [{ config: { types: ['bug'] } }, 'syncConfig', [{ types: ['bug'] }]],
};

function recording(): { backend: TaskBackend; calls: [string, unknown[]][] } {
	const calls: [string, unknown[]][] = [];
	const backend = new Proxy({ kind: 'local', capabilities: { marker: true } } as unknown as Record<string, unknown>, {
		get: (target, name: string) =>
			name in target
				? target[name]
				: (...args: unknown[]) => {
						calls.push([name, args]);
						return Promise.resolve(`${name} result`);
					},
	}) as unknown as TaskBackend;
	return { backend, calls };
}

describe('runOperation', () => {
	it('has a case for every operation of the catalogue', () => {
		// `projectSettings` is not a call of a backend.
		expect([...Object.keys(CASES), 'capabilities', 'projectSettings'].sort()).toEqual(
			Object.keys(OPERATION_CATALOGUE).sort()
		);
	});

	it.each(Object.entries(CASES))(
		'%s calls the port once with the input',
		async (operation, [input, method, args]) => {
			const { backend, calls } = recording();
			const isWrite = OPERATION_CATALOGUE[operation as OperationName].effect === 'write';
			const takesStamp = isWrite && operation !== 'syncLabels' && operation !== 'syncConfig';

			const result = await runOperation(
				backend,
				operation as keyof typeof CASES,
				input,
				takesStamp ? { stamp } : {}
			);

			expect(result).toBe(`${method} result`);
			expect(calls).toEqual([[method, args]]);
		}
	);

	it('capabilities answers the declaration', async () => {
		expect(await runOperation(recording().backend, 'capabilities', {})).toEqual({ marker: true });
	});

	it('builds the terminal-status predicate from the list', async () => {
		const { backend, calls } = recording();
		await runOperation(backend, 'getOpenBlockers', { id: 'a', terminalStatuses: ['done'] });
		const isTerminal = calls[0]![1][1] as (status: string) => boolean;
		expect([isTerminal('done'), isTerminal('todo')]).toEqual([true, false]);
	});

	it('a deleteTasks with an expected revision deletes that one task under it', async () => {
		const { backend, calls } = recording();
		await runOperation(backend, 'deleteTasks', { ids: ['a'], expectedRevision: 'r1' });
		expect(calls).toEqual([['deleteTask', ['a', { expectedRevision: 'r1' }]]]);
	});

	it('refuses an expected revision for several tasks', async () => {
		await expect(
			runOperation(recording().backend, 'deleteTasks', { ids: ['a', 'b'], expectedRevision: 'r1' })
		).rejects.toThrow('deleteTasks.expectedRevision: needs exactly one id');
	});

	it('syncLabels on a backend without it is unsupported, with a fix', async () => {
		const backend = { kind: 'local' } as unknown as TaskBackend;
		await expect(runOperation(backend, 'syncLabels', {})).rejects.toThrow(UnsupportedByBackendError);
	});
});
