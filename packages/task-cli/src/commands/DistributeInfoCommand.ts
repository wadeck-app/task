// `task distribute aliases|allow-set|check`: prints what the admin of this node needs for the distribute plugin. Needs no project.
// Nothing is sent, signed or submitted.
import { ConfigDir } from '@wadeck-app/shared-cli';
import { checkDistribute, describeAlias, describeAllowSet } from '@wadeck-app/task-service';

import { errorOutput, jsonResult } from '../cli/output.js';
import type { CommandResult } from '../cli/output.js';

const USAGE =
	'Usage: task distribute aliases|allow-set|check [--json]\n' +
	'  aliases    the text of the alias `task` for THIS node (node + staged adapter + apply), to give to: machine admin alias\n' +
	'  allow-set  the allow templates, one per operation (the same for every node), for the network-wide distribute-allow document\n' +
	'  check      this node: staged adapter current, alias usable; every problem with its fix, exit 1 when any';

export function isDistributeHelp(rest: readonly string[]): boolean {
	return rest[0] === undefined || rest[0] === '--help' || rest[0] === 'help';
}

export function distributeHelp(): CommandResult {
	return { exitCode: 0, output: USAGE };
}

export function runDistributeInfo(rest: readonly string[], jsonMode: boolean, nodePath: string = process.execPath): CommandResult {
	const [sub, ...extra] = rest;
	if (extra.length > 0) return errorOutput(jsonMode, `unexpected argument: ${extra[0]!}`, USAGE);
	const input = { configDir: ConfigDir.get('task'), nodePath };
	switch (sub) {
		case 'aliases': {
			const alias = describeAlias(input);
			if (jsonMode) return { exitCode: alias.problems.length > 0 ? 1 : 0, output: JSON.stringify(alias, null, 2) };
			return {
				exitCode: alias.problems.length > 0 ? 1 : 0,
				output: [alias.text, ...alias.problems.map(problem => `PROBLEM: ${problem}`)].join('\n'),
			};
		}
		case 'allow-set': {
			const set = describeAllowSet();
			if (jsonMode) return jsonResult(set);
			return { exitCode: 0, output: set.entries.map(entry => `${entry.text}${entry.stdin === undefined ? '' : `   (stdin: ${entry.stdin.format}, ${entry.stdin.chars}, max ${entry.stdin.max})`}`).join('\n') };
		}
		case 'check': {
			const check = checkDistribute(input);
			const code = check.problems.length > 0 ? 1 : 0;
			if (jsonMode) return { exitCode: code, output: JSON.stringify(check, null, 2) };
			return {
				exitCode: code,
				output: [`adapter: ${check.adapter.state} (${check.adapter.path})`, `alias: ${check.alias.text}`, ...check.problems.map(problem => `PROBLEM: ${problem}`)].join('\n'),
			};
		}
		default:
			return errorOutput(jsonMode, `unknown subcommand: ${sub}`, USAGE);
	}
}
