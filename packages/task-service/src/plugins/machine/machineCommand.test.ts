import { BackendRejectedError } from '@wadeck-app/task-core';
import { describe, expect, it } from 'vitest';

import {
	INPUT_DECLARATION_ARGS,
	MACHINE_INPUT_MAX_BYTES,
	allowEntryText,
	peerProblem,
	projectProblem,
	serveCommand,
	serveTemplate,
} from './machineCommand.js';

// Everything that reaches the command line of the peer is a name checked here: the peer's shell receives the line unescaped.
const INJECTIONS = [
	'a;b',
	'a&&b',
	'a|b',
	'$(x)',
	'`x`',
	'a b',
	'a"b',
	"a'b",
	'a>b',
	'a<b',
	'a\nb',
	'a\\b',
	'a%PATH%',
	'-p',
	'--shell',
	'.hidden',
	String.fromCharCode(233),
	'',
	'a'.repeat(65),
];

describe('the names that end up in the command line of the peer', () => {
	it.each(INJECTIONS)('%j is refused as a project', value => {
		expect(projectProblem(value)).toBeTypeOf('string');
		expect(() => serveCommand(value)).toThrow(BackendRejectedError);
	});

	it.each(INJECTIONS)('%j is refused as a machine reference', value => {
		expect(peerProblem(value)).toBeTypeOf('string');
	});

	it('plain names, ids and dotted names pass', () => {
		for (const value of ['shop', 'shop-2', 'a.b_c', '64b45cd9', 'Thinkcentre', 'a'.repeat(64)]) {
			expect(projectProblem(value)).toBeUndefined();
			expect(peerProblem(value)).toBeUndefined();
		}
	});

	it('anything that is not a text is refused', () => {
		expect(peerProblem(undefined)).toBeTypeOf('string');
		expect(projectProblem(12)).toBeTypeOf('string');
	});
});

describe('the command and the allow entry', () => {
	it('is one printable-ASCII line with the project and --stdio', () => {
		expect(serveCommand('shop')).toBe('task serve -p shop --stdio');
	});

	it('the allow entry is the exact command the admin must allow, with the shell when one is set', () => {
		expect(allowEntryText('thinkcentre', 'shop', undefined)).toBe(
			'machine admin allow thinkcentre --stdin json --stdin-max 64k --stdin-chars utf8-text -- "task serve -p <p:name> --stdio"'
		);
		expect(allowEntryText('thinkcentre', 'shop', 'sh')).toBe(
			'machine admin allow thinkcentre --shell sh --stdin json --stdin-max 64k --stdin-chars utf8-text -- "task serve -p <p:name> --stdio"'
		);
	});

	it('the allow entry is ONE typed template for every project of the peer; a project with a dot needs the (dot) form', () => {
		expect(serveTemplate('test-gitlab')).toBe('task serve -p <p:name> --stdio');
		expect(serveTemplate('c4bd94c6')).toBe('task serve -p <p:name> --stdio');
		expect(serveTemplate('my.app')).toBe('task serve -p <p:name(dot)> --stdio');
		expect(allowEntryText('thinkcentre', 'my.app', undefined)).toBe(
			'machine admin allow thinkcentre --stdin json --stdin-max 64k --stdin-chars utf8-text -- "task serve -p <p:name(dot)> --stdio"'
		);
	});

	it('never prints an entry for a project that could not run', () => {
		expect(() => allowEntryText('thinkcentre', 'a;b', undefined)).toThrow('cannot be put in a command line');
	});

	it('the input declaration sent with every call is the rule of the entry: json, utf8-text, 64k (the cap of the transport)', () => {
		expect(INPUT_DECLARATION_ARGS).toEqual(['--stdin-format', 'json', '--stdin-chars', 'utf8-text', '--stdin-max', '64k']);
		expect(MACHINE_INPUT_MAX_BYTES).toBe(64 * 1024);
	});

	it('names the fix when the project is not safe', () => {
		const error = (() => {
			try {
				return serveCommand('a;b');
			} catch (e) {
				return e as BackendRejectedError;
			}
		})() as BackendRejectedError;

		expect(error.hint).toContain('transport.options.project');
	});
});
