import { describeError } from '@wadeck-app/task-service';
import type { TaskSummary } from '@wadeck-app/task-core';

/** What a command hands back to the process entry: the exit code and the text for stdout (0) or stderr (otherwise). */
export interface CommandResult {
	exitCode: number;
	output: string;
}

/** A failed command: `{"error": ..., "hint": ...}` in JSON mode (no `hint` key without one), else `Error: <message>` followed by the hint line. */
export function errorOutput(jsonMode: boolean, message: string, hint?: string): CommandResult {
	if (jsonMode) {
		return { exitCode: 1, output: JSON.stringify(hint ? { error: message, hint } : { error: message }) };
	}
	const lines = [`Error: ${message}`];
	if (hint) lines.push(hint);
	return { exitCode: 1, output: lines.join('\n') };
}

/** The exit code of a write handed over with `--no-wait`: neither a success (0) nor a failure (1). */
export const SUBMITTED_EXIT_CODE = 3;

/** What a failed distributed write adds to the JSON answer. */
const DISTRIBUTION_DETAILS = ['state', 'operationId', 'machines', 'divergence'];

/** A failed command whose cause is a thrown error: its message plus the actionable hint it carries, if any. */
export function failure(jsonMode: boolean, error: unknown): CommandResult {
	const { message, hint, details } = describeError(error);
	const result = errorOutput(jsonMode, message, hint);
	if (!('operationId' in details)) return result;
	const exitCode = details['state'] === 'submitted' ? SUBMITTED_EXIT_CODE : result.exitCode;
	if (!jsonMode) return { ...result, exitCode };
	const extra = Object.fromEntries(DISTRIBUTION_DETAILS.filter(key => details[key] !== undefined).map(key => [key, details[key]]));
	return { exitCode, output: JSON.stringify({ ...(JSON.parse(result.output) as object), ...extra }) };
}

/** A successful command printing `value` as indented JSON. */
export function jsonResult(value: unknown): CommandResult {
	return { exitCode: 0, output: JSON.stringify(value, null, 2) };
}

/** Runs a use case (sync or async) and prints its result as JSON; a thrown or rejected error becomes the failure answer. */
export async function runJson(jsonMode: boolean, useCase: () => unknown): Promise<CommandResult> {
	try {
		return jsonResult(await useCase());
	} catch (error) {
		return failure(jsonMode, error);
	}
}

/** One task as a plain-text line: `  <id>  <title>  [<status>]`, with its key first (`  TASK-12  <id>  ...`) when the row carries a real one (a taskKey other than the id). */
export function taskLine(task: Pick<TaskSummary, 'id' | 'title' | 'status'> & { taskKey?: string }): string {
	const key = task.taskKey === undefined || task.taskKey === task.id ? '' : `${task.taskKey}  `;
	return `  ${key}${task.id}  ${task.title}  [${task.status}]`;
}
