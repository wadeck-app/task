import { describe, expect, it } from 'vitest';

import { OPERATION_CATALOGUE, OperationInputError, checkOperationInput } from './catalogue';
import type { OperationName } from './catalogue';
import { COMMENT_AUTHOR_MAX, COMMENT_TEXT_MAX } from '../tasks/taskComments';
import { ASSIGNEE_MAX, HOLDER_PID_MAX, HOLDER_TEXT_MAX, PRIORITY_MAX, REQUESTER_MAX } from '../tasks/taskFields';

const at = '2027-01-01T00:00:00.000Z';
const x = (n: number): string => 'x'.repeat(n);
const file = { name: 'a.png', alt: 'a', mimeType: 'image/png', bytes: new Uint8Array(1) };

/** One accepted input per operation: the type of the record makes the compiler refuse a missing operation. */
const SAMPLES: Record<OperationName, Record<string, unknown>> = {
	capabilities: {},
	projectSettings: {},
	list: {},
	listPage: { parentId: null, statusIn: ['done'], text: 'a', limit: 1, cursor: '1' },
	get: { id: 'a' },
	getMany: { ids: ['a'] },
	findByPrefix: { prefix: 'a' },
	resolve: { prefix: 'a' },
	listLabels: {},
	getLinks: { id: 'a' },
	getLinksLenient: { id: 'a' },
	getOpenBlockers: { id: 'a', terminalStatuses: ['done'] },
	getUnblockedBy: { blockerId: 'a', terminalStatuses: ['done'] },
	getChildren: { id: 'a' },
	getTree: { id: 'a' },
	getForest: { parentId: 'a' },
	getDescendants: { id: 'a' },
	getFullTree: { id: 'a' },
	getAncestors: { id: 'a' },
	prepare: { priority: true },
	create: {
		title: 't',
		status: 'backlog',
		parentId: 'a',
		description: 'd',
		priority: 'high',
		requester: 'r',
		notBefore: at,
		attachments: [file],
		idempotencyKey: 'abcdefgh',
	},
	updateStatus: { id: 'a', status: 'done', expectedRevision: 'r' },
	setText: { id: 'a', title: 't', description: 'd' },
	setType: { id: 'a', type: 'bug' },
	clearType: { id: 'a' },
	addLabel: { id: 'a', label: 'l' },
	removeLabel: { id: 'a', label: 'l' },
	setMeta: { id: 'a', key: 'k', value: '' },
	removeMeta: { id: 'a', key: 'k' },
	setParent: { id: 'a', parentId: 'b' },
	removeParent: { id: 'a' },
	addLink: { id: 'a', type: 'blockedBy', targetId: 'b' },
	removeLink: { id: 'a', type: 'causedBy', targetId: 'b' },
	addComment: { id: 'a', text: 't', author: 'w', attachments: [file] },
	editComment: { id: 'a', commentId: 'c', text: 't' },
	removeComment: { id: 'a', commentId: 'c' },
	setPriority: { id: 'a', priority: 'high' },
	clearPriority: { id: 'a' },
	setAssignee: { id: 'a', assignee: 'w', expected: null },
	clearAssignee: { id: 'a' },
	claim: {
		id: 'a',
		claimedBy: 'w',
		leaseUntil: at,
		now: at,
		force: true,
		renew: false,
		holder: { host: 'h', machineId: 'm', pid: 1, procStart: 's', sessionId: 'i' },
	},
	release: { id: 'a', claimedBy: 'w', force: true },
	addAttachments: { id: 'a', attachments: [file] },
	deleteTasks: { ids: ['a', 'b'] },
	syncLabels: { dryRun: true },
	syncConfig: { config: { statuses: ['todo'] } },
};

function refusal(name: OperationName, input: unknown): OperationInputError {
	try {
		checkOperationInput(name, input);
	} catch (error) {
		if (error instanceof OperationInputError) return error;
		throw error;
	}
	throw new Error(`${name} accepted ${JSON.stringify(input)}`);
}

describe('operation catalogue', () => {
	it.each(Object.keys(SAMPLES) as OperationName[])(
		'%s: has its schema number, accepts its input, refuses an unknown field',
		name => {
			expect(OPERATION_CATALOGUE[name].schema).toBe(
				(
					{
						claim: 4,
						release: 4,
						setAssignee: 2,
						clearAssignee: 2,
						create: 2,
						addComment: 2,
						addAttachments: 2,
					} as Record<string, number>
				)[name] ?? 1
			);
			expect(() => checkOperationInput(name, SAMPLES[name])).not.toThrow();
			expect(refusal(name, { ...SAMPLES[name], surprise: 1 }).field).toBe('surprise');
		}
	);

	it('lists no operation without a sample', () => {
		expect(Object.keys(OPERATION_CATALOGUE).sort()).toEqual(Object.keys(SAMPLES).sort());
	});

	it.each<[OperationName, string, unknown]>([
		['addComment', 'text', x(COMMENT_TEXT_MAX + 1)],
		['addComment', 'author', x(COMMENT_AUTHOR_MAX + 1)],
		['setAssignee', 'assignee', x(ASSIGNEE_MAX + 1)],
		['setAssignee', 'expected', x(ASSIGNEE_MAX + 1)],
		['setPriority', 'priority', x(PRIORITY_MAX + 1)],
		['create', 'requester', x(REQUESTER_MAX + 1)],
		['create', 'idempotencyKey', x(129)],
		['create', 'idempotencyKey', x(7)],
		['create', 'attachments', Array(11).fill(file)],
		['create', 'attachments', [{ ...file, bytes: new Uint8Array(10 * 1024 * 1024 + 1) }]],
		['claim', 'holder', { host: x(HOLDER_TEXT_MAX + 1) }],
		['claim', 'holder', { host: 'h', pid: HOLDER_PID_MAX + 1 }],
		['claim', 'holder', { host: 'h', extra: 1 }],
		['addLink', 'type', 'blocks'],
		['listPage', 'limit', 0],
		['deleteTasks', 'ids', 'a'],
		['deleteTasks', 'ids', [1]],
		['updateStatus', 'status', 1],
	])('%s refuses a bad %s', (name, field, value) => {
		const error = refusal(name, { ...SAMPLES[name], [field]: value });
		expect(error.operation).toBe(name);
		expect(error.field).toBe(field);
		expect(error.message).toContain(`${name}.${field}`);
	});

	it('refuses a missing required field and a non-object', () => {
		expect(refusal('updateStatus', { id: 'a' }).field).toBe('status');
		expect(refusal('get', null).message).toContain('get');
	});
});
