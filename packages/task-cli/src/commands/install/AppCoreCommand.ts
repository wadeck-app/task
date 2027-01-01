// task cli register | unregister -- tell app-core where the task app-module lives, or remove it.
import {
	attemptStagedRegistration,
	attemptUnregistration,
	type AppCoreAttempt,
} from '../../appcore/AppCoreRegistration.js';

import { resolveAppModuleManifest } from '../../appModuleManifest.js';
import type { CommandResult } from '../../cli/io/output.js';
import { defineTaskActor, describeActorResult, type ActorDefinitionResult } from './actorDefinition.js';

export interface AppCoreCommandDeps {
	resolveManifest: () => string;
	register: (manifestPath: string) => Promise<AppCoreAttempt>;
	unregister: () => Promise<AppCoreAttempt>;
	/** `register` only; default {@link defineTaskActor}. */
	defineActor?: () => Promise<ActorDefinitionResult>;
}

const defaultDeps: AppCoreCommandDeps = {
	resolveManifest: () => resolveAppModuleManifest(),
	register: attemptStagedRegistration,
	unregister: attemptUnregistration,
};

function failure(jsonMode: boolean, message: string, status?: string): CommandResult {
	if (jsonMode) {
		return {
			exitCode: 1,
			output: JSON.stringify(status === undefined ? { error: message } : { error: message, status }),
		};
	}
	return { exitCode: 1, output: `Error: ${message}` };
}

async function runAppCore(
	action: 'register' | 'unregister',
	jsonMode: boolean,
	deps: AppCoreCommandDeps
): Promise<CommandResult> {
	let attempt: AppCoreAttempt;
	if (action === 'register') {
		let manifestPath: string;
		try {
			manifestPath = deps.resolveManifest();
		} catch (error) {
			return failure(jsonMode, (error as Error).message);
		}
		attempt = await deps.register(manifestPath);
	} else {
		attempt = await deps.unregister();
	}

	if (!attempt.ok) {
		return failure(jsonMode, attempt.message, attempt.status);
	}
	return jsonMode
		? { exitCode: 0, output: JSON.stringify({ ok: true, status: attempt.status, message: attempt.message }) }
		: { exitCode: 0, output: attempt.message };
}

/**
 * Exit 0 when app-core took it, or is absent / not running (deferred, skipped: nothing to fix, said
 * clearly). `unconfirmed` (app-core is up but did not answer in time; it may have applied the call) is exit 0 too: it
 * is not a failure and nothing is known to be wrong, so a script chaining on the exit code is not broken by a slow
 * module load; the text and `--json` carry `status: 'unconfirmed'` plus the command to re-run, and a script that needs
 * certainty tests `status`. Exit 1 with the reason when app-core refuses, the call fails or the manifest cannot be found.
 * `register` also defines the machine actor `task` and reports it; that never changes the exit code.
 */
export async function runAppCoreCommand(
	action: 'register' | 'unregister',
	jsonMode: boolean,
	deps: AppCoreCommandDeps = defaultDeps
): Promise<CommandResult> {
	const result = await runAppCore(action, jsonMode, deps);
	if (action !== 'register') return result;
	const actor = await (deps.defineActor ?? defineTaskActor)();
	return {
		...result,
		output: jsonMode
			? JSON.stringify({ ...(JSON.parse(result.output) as object), actor })
			: `${result.output}\n${describeActorResult(actor)}`,
	};
}
