import { describe, expect, it } from 'vitest';

import { ActorMessageError, encodeActorMessage, parseActorCommand } from './actorMessage.js';

const HASH = '0123456789ab';

describe('actor message (the one definition shared by the sender and the actor)', () => {
	it('encodes an operation as the command line and the JSON input, and the command parses back', () => {
		const message = encodeActorMessage('updateStatus', { id: 'abc', status: 'done' }, 'demo', HASH);
		expect(message).toEqual({
			command: `task updateStatus -v 1 -c ${HASH} -p demo`,
			stdin: '{"id":"abc","status":"done"}',
		});
		expect(parseActorCommand(message.command)).toEqual({
			operation: 'updateStatus',
			project: 'demo',
			schema: 1,
			configHash: HASH,
		});
	});

	it('parses the short form (schema 1, nothing to compare)', () => {
		expect(parseActorCommand('task create -p My Project')).toEqual({
			operation: 'create',
			project: 'My Project',
			schema: 1,
		});
	});

	it('leaves absent fields out of the payload', () => {
		const message = encodeActorMessage('setText', { id: 'a', title: 't', description: undefined }, 'demo', HASH);
		expect(message.stdin).toBe('{"id":"a","title":"t"}');
	});

	it.each([
		[
			'a name the allow pattern cannot match',
			() => encodeActorMessage('clearType', { id: 'a' }, 'My Project', HASH),
		],
		[
			'a prefix or a key instead of a full id',
			() => encodeActorMessage('clearType', { id: 'TASK-1/x' }, 'demo', HASH),
		],
		[
			'an operation that is not carried',
			() => encodeActorMessage('claim' as never, { id: 'a' } as never, 'demo', HASH),
		],
		[
			'a field the message does not carry',
			() => encodeActorMessage('clearType', { id: 'a', expectedRevision: 'r' }, 'demo', HASH),
		],
		[
			'a payload over the limit',
			() => encodeActorMessage('setMeta', { id: 'a', key: 'k', value: 'x'.repeat(70_000) }, 'demo', HASH),
		],
		[
			'too many ids',
			() =>
				encodeActorMessage(
					'deleteTasks',
					{ ids: Array.from({ length: 501 }, (_, i) => `t${i}`) },
					'demo',
					HASH
				),
		],
	])('refuses %s before anything is sent', (_name, encode) => {
		expect(encode).toThrow(ActorMessageError);
	});
});

describe('characters the delivering layer refuses raw', () => {
	// DEL, C1 controls, Arabic letter mark, bidi marks, embeddings, overrides and isolates.
	const codes = [0x7f, 0x80, 0x85, 0x9f, 0x61c, 0x200e, 0x200f, 0x202a, 0x202e, 0x2066, 0x2069];

	it('are written as JSON escapes in stdin and read back unchanged', () => {
		const title = `a${codes.map(code => String.fromCodePoint(code)).join('')}z`;
		const { stdin } = encodeActorMessage('setText', { id: 'a', title }, 'demo', HASH);
		expect(codes.filter(code => stdin.includes(String.fromCodePoint(code)))).toEqual([]);
		expect(stdin).toContain('\\u007f');
		expect(stdin).toContain('\\u202e');
		expect((JSON.parse(stdin) as { title: string }).title).toBe(title);
	});
});
