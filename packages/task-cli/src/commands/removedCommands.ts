// `task claim` and `task release` are removed: the answer is the command line that replaces the one typed.
import { errorOutput } from '../cli/io/output.js';
import type { CommandResult } from '../cli/io/output.js';

function valueOf(rest: readonly string[], flag: string): string | undefined {
	const at = rest.indexOf(flag);
	const value = at === -1 ? undefined : rest[at + 1];
	return value === undefined || value.startsWith('-') ? undefined : value;
}

export function removedAssignmentCommand(
	command: 'claim' | 'release',
	rest: readonly string[],
	jsonMode: boolean
): CommandResult {
	const id = rest[0] === undefined || rest[0].startsWith('-') ? '<id>' : rest[0];
	const name = valueOf(rest, '--as') ?? '<name>';
	const hint =
		command === 'claim'
			? `Run: task set-assignee ${id} ${name} --lease ${valueOf(rest, '--lease') ?? '30m'} (or task next --as ${name} to take the next available task). Details: task claim --help`
			: `Run: task unset-assignee ${id} --expected ${name}. Details: task release --help`;
	return errorOutput(jsonMode, `task ${command} was removed`, hint);
}
