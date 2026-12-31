import { describe, expect, it } from 'vitest';

import { decodeWireName, encodeWireName } from './attachmentWire.js';
import { encodeActorMessage, parseActorCommand } from './actorMessage.js';

const file = { name: 'a.png', mimeType: 'image/png', bytes: new Uint8Array([1, 2]) };
const HASH = '0123456789ab';

describe('the name of a file in a message', () => {
	it('is the plain file name when the alt text adds nothing', () => {
		expect(encodeWireName('\u00e9t\u00e9 shot.png')).toBe('\u00e9t\u00e9 shot.png');
		expect(encodeWireName('a.png', 'a.png')).toBe('a.png');
	});

	it.each([
		['a.png', 'the login page / error'],
		['a#1 100%.png', undefined],
		['a.png', 'two\nlines \\ #hash %2F'],
	])('carries %j with the alt %j, without any character a name may not hold', (name, alt) => {
		const wire = encodeWireName(name, alt);
		expect(wire).not.toMatch(/[/\\\p{Cc}]/u);
		expect(decodeWireName(wire)).toEqual({ name, ...(alt === undefined ? {} : { alt }) });
	});

	it('is refused over 255 bytes, naming the file and the limit', () => {
		expect(() => encodeWireName('a.png', '\u00e9'.repeat(130))).toThrow(/a\.png.*255/s);
	});
});

describe('a message with files', () => {
	it('keeps the files out of the payload and carries schema 2', () => {
		const message = encodeActorMessage(
			'addAttachments',
			{ id: 'abc', attachments: [{ ...file, alt: 'x' }] },
			'demo',
			HASH
		);
		expect(JSON.parse(message.stdin)).toEqual({ id: 'abc' });
		expect(message.files).toEqual([{ name: 'a.png#x', bytes: file.bytes }]);
		expect(parseActorCommand(message.command)).toMatchObject({ operation: 'addAttachments', schema: 2 });
	});

	it.each([
		['create', { title: 't', status: 'backlog' }],
		['addComment', { id: 'abc', text: 't' }],
	] as const)('%s: schema 2 with files, still 1 without (a node on an older task applies it)', (operation, input) => {
		const plain = encodeActorMessage(operation, input as never, 'demo', HASH);
		expect(parseActorCommand(plain.command)!.schema).toBe(1);
		expect(plain).not.toHaveProperty('files');
		const withFile = encodeActorMessage(operation, { ...input, attachments: [file] } as never, 'demo', HASH);
		expect(parseActorCommand(withFile.command)!.schema).toBe(2);
		expect(withFile.stdin).toBe(plain.stdin);
		expect(withFile.files).toHaveLength(1);
	});
});
