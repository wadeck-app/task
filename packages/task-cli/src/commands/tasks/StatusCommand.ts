// task status list: the valid statuses of the project, in order, with the default and the terminal ones.
import { listStatuses } from '@wadeck-app/task-service';
import type { StatusInfo, TaskServiceContext } from '@wadeck-app/task-service';

import type { ProjectCommand } from '../../cli/parsing/env.js';
import { STATUS_HELP } from '../../cli/parsing/help.js';
import { errorOutput, jsonResult } from '../../cli/io/output.js';

export const STATUS_LIST_USAGE = 'Usage: task status list [--json]';

/** `task status` / `task status --help` need no project: the dispatcher answers them before resolving one. */
export function isStatusHelp(rest: readonly string[]): boolean {
	return rest[0] === undefined || rest[0] === '--help';
}

/**
 * The warning for a project where NO status is terminal: a finished task stays "open" (list --open, --actionable and next keep
 * offering it) until a status is declared terminal. Undefined when one exists. The default status set declares none.
 */
export function noTerminalStatusWarning(ctx: TaskServiceContext): string | undefined {
	if (listStatuses(ctx).some(status => status.terminal)) return undefined;
	return (
		'warning: no status of this project is terminal, so finished tasks still count as open. ' +
		'Declare one in the project config (the path is printed by task storage show), e.g. statuses: [backlog, in-progress, { name: done, terminal: true }]'
	);
}

/** `doing (default)`, `done (terminal)`, `rejected (terminal, negative)`, `only (default, terminal)`, or the bare name. */
function statusLine(status: StatusInfo): string {
	const markers = [
		...(status.default ? ['default'] : []),
		...(status.terminal ? ['terminal'] : []),
		...(status.outcome === 'negative' ? ['negative'] : []),
	];
	return markers.length === 0 ? status.name : `${status.name} (${markers.join(', ')})`;
}

export const runStatus: ProjectCommand = (rest, { jsonMode, ctx }) => {
	const [subCmd, ...args] = rest;
	if (isStatusHelp(rest)) {
		return { exitCode: 0, output: STATUS_HELP };
	}
	if (subCmd !== 'list') {
		return errorOutput(jsonMode, `unknown task status subcommand: ${subCmd}`, 'Valid subcommands: list');
	}
	if (args.length > 0) {
		return errorOutput(jsonMode, `unexpected argument: ${args[0]}`, STATUS_LIST_USAGE);
	}
	const statuses = listStatuses(ctx);
	const warning = noTerminalStatusWarning(ctx);
	if (warning !== undefined) process.stderr.write(`${warning}\n`);
	if (jsonMode) return jsonResult(statuses);
	return { exitCode: 0, output: statuses.map(statusLine).join('\n') };
};
