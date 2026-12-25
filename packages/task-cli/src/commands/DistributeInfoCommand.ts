// `task distribute aliases|allow-set|check`: prints what the admin of this node needs for the distribute plugin. Needs no project.
// Nothing is sent, signed or submitted.
import { checkDistribute, describeAlias, describeAllowSet, globalBinOf } from '@wadeck-app/task-service';

import { errorOutput, jsonResult } from '../cli/output.js';
import type { CommandResult } from '../cli/output.js';

const USAGE =
	'Usage: task distribute aliases|allow-set|check [--node <path>] [--bin <path>] [--signed <alias text>, check only] [--json]\n' +
	'  aliases    the text of the alias `task` for THIS node (node + the global task install + distribute apply), to give to: machine admin alias; --node / --bin name another node and bin/task.js (the stable link path, e.g. the one that survives a Node upgrade) instead of the running ones\n' +
	'  allow-set  the batch-allow manifest v1 (one template per operation; the alias text is THIS node\'s): pipe it to machine batch-allow <machine> --manifest -\n' +
	'  check      this node: alias usable (the global install exists); --signed = the text signed now, a difference means sign again; every problem with its fix, exit 1 when any';

export function isDistributeHelp(rest: readonly string[]): boolean {
	return rest[0] === undefined || rest[0] === '--help' || rest[0] === 'help';
}

export function distributeHelp(): CommandResult {
	return { exitCode: 0, output: USAGE };
}

export function runDistributeInfo(
	rest: readonly string[],
	jsonMode: boolean,
	nodePath: string = process.execPath,
	bundlePath: string | undefined = process.argv[1]
): CommandResult {
	const [sub, ...extra] = rest;
	const option: Record<string, string | undefined> = {};
	const allowed = sub === 'check' ? ['--signed', '--node', '--bin'] : ['--node', '--bin'];
	for (let i = 0; i < extra.length; i += 2) {
		const flag = extra[i]!;
		if (!allowed.includes(flag)) return errorOutput(jsonMode, `unexpected argument: ${flag}`, USAGE);
		const value = extra[i + 1];
		if (value === undefined || value.startsWith('--')) return errorOutput(jsonMode, `${flag} needs a value`, USAGE);
		if (option[flag] !== undefined) return errorOutput(jsonMode, `${flag} given twice`, USAGE);
		option[flag] = value;
	}
	if (option['--bin'] === undefined && bundlePath === undefined) {
		return errorOutput(jsonMode, 'cannot tell which task install is running', 'Run the globally installed task, or pass --bin <path of bin/task.js>.');
	}
	const signed = option['--signed'];
	const input = {
		nodePath: option['--node'] ?? nodePath,
		binPath: option['--bin'] ?? globalBinOf(bundlePath!),
		...(signed === undefined ? {} : { signed }),
	};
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
			// The manifest is JSON in both modes: it is piped to machine batch-allow / allow-set-all. An alias the machine cannot hold is an error.
			const alias = describeAlias(input);
			if (alias.problems.length > 0) return errorOutput(jsonMode, alias.problems[0]!, alias.problems.slice(1).join('\n') || undefined);
			return jsonResult(describeAllowSet(alias.text));
		}
		case 'check': {
			const check = checkDistribute(input);
			const code = check.problems.length > 0 ? 1 : 0;
			if (jsonMode) return { exitCode: code, output: JSON.stringify(check, null, 2) };
			return {
				exitCode: code,
				output: [`alias: ${check.alias.text}`, ...check.problems.map(problem => `PROBLEM: ${problem}`)].join('\n'),
			};
		}
		default:
			return errorOutput(jsonMode, `unknown subcommand: ${sub}`, USAGE);
	}
}
