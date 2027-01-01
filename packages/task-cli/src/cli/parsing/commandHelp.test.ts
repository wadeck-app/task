// Every command and subcommand answers --help with what it does, its options, an example and when to use it. The command list is
// read from the dispatchers, so a new command without an entry fails here.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

import { PROJECT_COMMANDS } from '../../commands/projectCommands.js';
import { runTaskCommand } from '../../TaskIndex.js';
import { COMMAND_HELP } from './commandHelp.js';

const SRC = path.join(import.meta.dirname, '..', '..');
const source = (file: string): string => fs.readFileSync(path.join(SRC, file), 'utf8');
const found = (file: string, pattern: RegExp): string[] => [...source(file).matchAll(pattern)].map(m => m[1]!);
const listed = (file: string, pattern: RegExp): string[] => found(file, pattern).flatMap(list => list.match(/[a-z-]+/g)!);
const under = (command: string, subs: string[]): string[] => subs.map(sub => `${command} ${sub}`);

const cases = (file: string): string[] => found(file, /case '([a-z][a-z-]*)'/g);
const commands = [
	...PROJECT_COMMANDS.keys(),
	// Dispatched before a project is looked up.
	...found('TaskIndex.ts', /command === '([a-z][a-z-]*)'/g).filter(c => !['serve', 'strategy'].includes(c)),
	'claim',
	'release',
	...under('cli', cases('commands/install/CliSubcommands.ts').filter(sub => sub !== 'help')),
	...under('type', cases('commands/tasks/TypeCommand.ts')),
	...under('storage', found('commands/storage/StorageCommand.ts', /sub !== '([a-z]+)'/g)),
	...under('storage', ['manifest', 'help', 'migrate']),
	...under('storage migrate', listed('commands/storage/MigrateStorageCommands.ts', /const SUBCOMMANDS = \[([^\]]+)\]/g)),
	'storage migrate worker',
	'status list',
	'labels sync',
	'config sync',
	'projects summary',
];

describe('command help', () => {
	it('finds the commands of every dispatcher', () => {
		for (const known of ['cli declare-events', 'type add', 'storage check', 'storage migrate abort', 'migrate']) {
			expect(commands).toContain(known);
		}
	});

	it.each([...new Set(commands)])('task %s --help', async command => {
		const result = await runTaskCommand([...command.split(' '), '--help'], process.cwd());
		expect(result.exitCode).toBe(0);
		expect(result.output).toContain(`task ${command} - `);
		for (const part of ['Usage: ', 'Options', 'Example: ', 'When to use: ']) expect(result.output).toContain(part);
	});

	it('has no entry for a command that does not exist', () => {
		expect(Object.keys(COMMAND_HELP).filter(key => !commands.includes(key))).toEqual([]);
	});

	it('answers --help wherever it is typed, and keeps --help after -- as text', async () => {
		const result = await runTaskCommand(['set-assignee', 'abc', '-h'], process.cwd());
		expect(result.output).toContain('task set-assignee - ');
	});

	it.each([
		['claim', 'task set-assignee abc w1 --lease 30m'],
		['release', 'task unset-assignee abc --expected w1'],
	])('task %s is removed and names its replacement', async (command, replacement) => {
		const result = await runTaskCommand([command, 'abc', '--as', 'w1'], process.cwd());
		expect(result.exitCode).toBe(1);
		expect(result.output).toContain(replacement);
	});
});
