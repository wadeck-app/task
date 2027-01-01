// What the CLI adds around a project whose writes are sent to every machine: `task config sync`, `task storage manifest`, and what a
// command says about where its write was applied.
import { distributionManifest, syncConfig } from '@wadeck-app/task-service';
import type { TaskServiceContext, WriteReceipt } from '@wadeck-app/task-service';

import type { ProjectCommand } from '../../cli/parsing/env.js';
import { errorOutput, failure, jsonResult } from '../../cli/io/output.js';
import type { CommandResult } from '../../cli/io/output.js';
import { VERSION } from '../../version.js';
import { actorSetupLine } from '../install/actorSetup.js';

export const runConfig: ProjectCommand = async (rest, { jsonMode, ctx }) => {
	if (rest.length !== 1 || rest[0] !== 'sync') {
		return errorOutput(
			jsonMode,
			`unknown task config command: ${rest.join(' ') || '(none)'}`,
			'Usage: task config sync [-p <project>]'
		);
	}
	try {
		const { sent } = await syncConfig(ctx);
		return jsonResult({ synced: sent });
	} catch (error) {
		return failure(jsonMode, error);
	}
};

/** `task storage manifest`: the allow patterns to sign on stdout and nothing else there; how to define the actor on stderr. */
export function manifestOutput(): CommandResult {
	const { text, fix } = actorSetupLine();
	process.stderr.write(`${text}\n  ${fix}\n`);
	return jsonResult(distributionManifest(VERSION));
}

const machines = (count: number): string => `${count} machine${count === 1 ? '' : 's'}`;

function describe(receipt: WriteReceipt): string[] {
	const later = receipt.deferredOn.length === 0 ? '' : `; ${receipt.deferredOn.join(', ')} apply on wake`;
	return [
		`applied on ${machines(receipt.appliedOn.length)}${later}`,
		...(receipt.ignoredOn.length === 0
			? []
			: [`ignored by ${receipt.ignoredOn.join(', ')}: the project is not registered there (project add <dir>)`]),
		...Object.entries(receipt.notes ?? {}).map(([machine, note]) => `${machine}: ${note}`),
	];
}

/**
 * The answer of a command whose writes were applied: `state` and `deferredOn` in its JSON, one sentence per write on stderr. A
 * command that sent nothing is returned as it is.
 */
export function withReceipts(result: CommandResult, ctx: TaskServiceContext): CommandResult {
	const receipts = ctx.takeReceipts?.() ?? [];
	if (receipts.length === 0) return result;
	for (const line of receipts.flatMap(describe)) process.stderr.write(`${line}\n`);
	// A command answering plain text has no JSON to add to: its receipts are on stderr above.
	if (result.exitCode !== 0 || !result.output.startsWith('{')) return result;
	const answer: unknown = JSON.parse(result.output);
	if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) return result;
	const deferredOn = [...new Set(receipts.flatMap(receipt => receipt.deferredOn))];
	return jsonResult({ ...answer, state: 'applied', deferredOn });
}
