// task projects summary: open/total tasks per project.
import { runProjectsSummary } from './GlobalViewCommands.js';
import { PROJECTS_HELP } from '../../cli/parsing/help.js';
import { errorOutput, failure } from '../../cli/io/output.js';
import type { CommandResult } from '../../cli/io/output.js';
import type { TaskPluginRegistry } from '@wadeck-app/task-service';

export async function runProjectsCommand(
	rest: string[],
	jsonMode: boolean,
	registry?: TaskPluginRegistry
): Promise<CommandResult> {
	const [subCmd, ...args] = rest;
	if (subCmd === undefined || subCmd === '--help') {
		return { exitCode: 0, output: PROJECTS_HELP };
	}
	if (subCmd !== 'summary') {
		return errorOutput(jsonMode, `unknown task projects subcommand: ${subCmd}`, 'Valid subcommand: summary');
	}
	try {
		// Awaited here, inside the try: a rejected summary must reach the catch below.
		return await runProjectsSummary(args, jsonMode, registry);
	} catch (error) {
		// The registry error carries its own fix.
		return failure(jsonMode, error);
	}
}
