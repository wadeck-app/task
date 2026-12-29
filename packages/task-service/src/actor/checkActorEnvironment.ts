// The self-check of the actor, run in its real environment: the registry it reads and every variable a project needs. Names and
// paths only, never a value.
import { defaultRegistryDir } from '@wadeck-app/project-sdk';

import { listKnownProjects } from '../projects/knownProjects.js';
import { resolveProjectReference } from '../projects/resolveProject.js';
import { ActorNotOptedInError, openWrappedStorage, tokenVariablesOf } from './actorProject.js';

export interface ActorEnvironmentCheck {
	ok: boolean;
	lines: string[];
}

export function checkActorEnvironment(env: NodeJS.ProcessEnv): ActorEnvironmentCheck {
	const lines: string[] = [];
	let ok = true;
	const error = (text: string): void => {
		ok = false;
		lines.push(`error: ${text}`);
	};
	if (!['XDG_CONFIG_HOME', 'HOME', 'USERPROFILE'].some(name => (env[name] ?? '') !== '')) {
		error('none of XDG_CONFIG_HOME, HOME, USERPROFILE is set: give the actor the one of the user who runs task');
	}
	const registryDir = defaultRegistryDir(env);
	lines.push(`registry: ${registryDir}`);
	const { projects, registryProblem } = listKnownProjects({ env });
	if (registryProblem !== null) error(`the registry at ${registryDir} cannot be read: ${registryProblem}`);
	else if (projects.length === 0) error(`the registry at ${registryDir} lists no project with a folder`);
	for (const known of projects) {
		try {
			const ctx = openWrappedStorage(resolveProjectReference(known.id, env), env);
			const missing = tokenVariablesOf(ctx).filter(name => (env[name] ?? '') === '');
			for (const name of missing) error(`project "${known.name}": the variable ${name} is not set`);
			if (ctx.store.capabilities.imposedStamps !== true) {
				lines.push(`warning: project "${known.name}": its ${ctx.store.kind} storage has no imposedStamps, the actor cannot write to it`);
			}
		} catch (cause) {
			// A project that does not take messages is a choice, not a broken environment.
			if (cause instanceof ActorNotOptedInError) {
				lines.push(`warning: project "${known.name}": not written by the actor. ${cause.message}. ${cause.hint}`);
			} else {
				error(`project "${known.name}": ${cause instanceof Error ? cause.message : String(cause)}`);
			}
		}
	}
	lines.push(ok ? `ok: ${projects.length} project(s) checked` : 'failed: fix the errors above');
	return { ok, lines };
}
