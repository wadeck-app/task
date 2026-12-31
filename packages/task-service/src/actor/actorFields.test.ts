// The allow patterns declare the payload of each operation: whatever the actor takes must pass them on every machine.
import { describe, expect, it } from 'vitest';

import { ACTOR_OPERATIONS, encodeActorMessage } from '@wadeck-app/task-core';
import type { ActorOperationName } from '@wadeck-app/task-core';

import { distributionManifest } from '../plugins/builtinPlugins.js';
import type { AllowField } from '../plugins/builtinPlugins.js';
import { parseActorInput } from './actorInput.js';

const manifest = distributionManifest('2027.1.1');
const fieldsOf = (operation: string): AllowField[] => {
	const id = operation.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
	return manifest.entries.find(e => e.id === id)!.stdin.fields;
};

// The rules of the machine for a closed field list (machine-core inputFields.ts, `name` of typedParams.ts).
const NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
function fits(value: unknown, fields: readonly AllowField[]): boolean {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	const record = value as Record<string, unknown>;
	if (Object.keys(record).some(key => !fields.some(f => f.key === key))) return false;
	return fields.every(({ key, type, optional }) => {
		if (!Object.hasOwn(record, key)) return optional === true;
		const v = record[key];
		switch (type.kind) {
			case 'name':
				return typeof v === 'string' && NAME.test(v);
			case 'text':
				return typeof v === 'string' && v.length <= type.max;
			case 'enum':
				return type.values.includes(v as string);
			case 'int':
				return Number.isSafeInteger(v) && (v as number) >= type.min && (v as number) <= type.max;
			case 'list':
				return Array.isArray(v) && v.length <= type.max && v.every(item => fits(item, type.fields));
		}
	});
}

const accepted = (operation: string, payload: unknown): boolean => {
	try {
		// The files of an attach come beside the payload.
		const files = [{ name: 'a.png', mimeType: 'image/png', bytes: new Uint8Array([1]) }];
		parseActorInput(operation, JSON.stringify(payload), operation === 'addAttachments' ? files : []);
		return true;
	} catch {
		return false;
	}
};

const ID = 'a1b2c3d4';
/** A valid payload of each operation. */
const BASE: Record<ActorOperationName, Record<string, unknown>> = {
	create: { title: 't', status: 'backlog' },
	updateStatus: { id: ID, status: 'done' },
	setText: { id: ID, title: 't' },
	setType: { id: ID, type: 'bug' },
	clearType: { id: ID },
	addLabel: { id: ID, label: 'x' },
	removeLabel: { id: ID, label: 'x' },
	setMeta: { id: ID, key: 'k', value: 'v' },
	removeMeta: { id: ID, key: 'k' },
	setParent: { id: ID, parentId: ID },
	removeParent: { id: ID },
	addLink: { id: ID, type: 'blockedBy', targetId: ID },
	removeLink: { id: ID, type: 'blockedBy', targetId: ID },
	addComment: { id: ID, text: 'hi' },
	editComment: { id: ID, commentId: 'abc123', text: 'hi' },
	removeComment: { id: ID, commentId: 'abc123' },
	setPriority: { id: ID, priority: 'low' },
	clearPriority: { id: ID },
	setAssignee: { id: ID, assignee: 'w', expected: '' },
	clearAssignee: { id: ID },
	addAttachments: { id: ID },
	claim: {
		id: ID,
		claimedBy: 'w',
		now: '2027-01-01T10:00:00.000Z',
		leaseUntil: '2027-01-01T10:30:00.000Z',
		holderHost: 'h',
		holderPid: 7,
		goneHolderPid: 6,
		renew: 'true',
	},
	release: { id: ID, claimedBy: 'w', force: 'true' },
	deleteTasks: { ids: [{ id: ID }] },
	syncConfig: { statuses: '["backlog"]' },
};

/** Values a careless or hostile sender could put in a field. */
const ODD: unknown[] = [
	null,
	'',
	' ',
	'-x',
	'x-',
	'a b',
	'\u00e9',
	'../x',
	'x'.repeat(64),
	'x'.repeat(65),
	'x'.repeat(200),
	'x'.repeat(20_000),
	`${' '.repeat(20_000)}x`,
	1,
	true,
	[],
	[ID],
	[{ id: ID }],
	[{ id: '-x' }],
	[{ id: ID, more: 1 }],
	Array.from({ length: 500 }, () => ({ id: ID })),
	Array.from({ length: 501 }, () => ({ id: ID })),
	{},
	{ statuses: ['a'] },
];

describe('declared stdin fields', () => {
	it.each(ACTOR_OPERATIONS)('%s: declares a closed list, and its valid payload fits it', operation => {
		expect(fieldsOf(operation).length).toBeGreaterThan(0);
		expect(accepted(operation, BASE[operation])).toBe(true);
		expect(fits(BASE[operation], fieldsOf(operation))).toBe(true);
	});

	it.each(ACTOR_OPERATIONS)('%s: nothing the actor takes falls outside them', operation => {
		const fields = fieldsOf(operation);
		const keys = [
			...fields.map(f => f.key),
			'attachments',
			'expectedRevision',
			'config',
			'storage',
			'holder',
			'goneHolder',
			'force',
			'extra',
		];
		const escaped = keys.flatMap(key =>
			ODD.flatMap((value, n) => {
				const payload = { ...BASE[operation], [key]: value };
				return accepted(operation, payload) && !fits(payload, fields) ? [`${key} <- odd value ${n}`] : [];
			})
		);
		expect(escaped).toEqual([]);
	});

	it('what the sender writes fits, for the three shapes the format cannot express as they are', () => {
		const messages = [
			encodeActorMessage('setAssignee', { id: ID, assignee: 'w', expected: null }, 'demo', '0123456789ab'),
			encodeActorMessage('deleteTasks', { ids: [ID] }, 'demo', '0123456789ab'),
			encodeActorMessage('syncConfig', { config: { statuses: ['a'], types: ['bug'] } }, 'demo', '0123456789ab'),
		];
		expect(messages.map(m => JSON.parse(m.stdin) as unknown)).toEqual([
			{ id: ID, assignee: 'w', expected: '' },
			{ ids: [{ id: ID }] },
			{ statuses: '["a"]', types: '["bug"]' },
		]);
		expect(parseActorInput('setAssignee', messages[0]!.stdin).input).toMatchObject({ expected: null });
		expect(parseActorInput('deleteTasks', messages[1]!.stdin).input).toEqual({ ids: [ID] });
		expect(parseActorInput('syncConfig', messages[2]!.stdin).input).toEqual({
			config: { statuses: ['a'], types: ['bug'] },
		});
	});

	it('the config payload cannot name anything but the shareable keys', () => {
		expect(fieldsOf('syncConfig').map(f => f.key)).toEqual([
			'statuses',
			'types',
			'priorities',
			'fields',
			'defaults',
			'board',
		]);
		expect(accepted('syncConfig', { storage: '{}' })).toBe(false);
		expect(accepted('syncConfig', { statuses: 'not json' })).toBe(false);
	});
});
