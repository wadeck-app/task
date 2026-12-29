// Test support of the `remote` storage: a disposable shared registry whose projects point at each other through the `local` transport.
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { TaskServiceContext } from '../context/context.js';
import { openTaskContext } from '../context/openContext.js';
import type { OpenTaskContextInput } from '../context/openContext.js';
import { resolveProjectReference } from '../projects/resolveProject.js';
import { ownConfigFile } from '../projects/storage.js';
import { createSharedRegistrySandbox } from './testHelpers.js';

export const remoteTo = (peer: string): string =>
	`storage:\n    type: remote\n    options:\n        peer: ${peer}\n        transport: { type: local }\n`;

export interface RemoteSandbox {
	env: NodeJS.ProcessEnv;
	/** Registers a project; `config` is its own config.yml (absent: none, so the local storage). */
	project: (name: string, config?: string) => Promise<void>;
	/** A context on the project, as a command opens it. Disposed by `cleanup`. */
	open: (name: string, extra?: Partial<OpenTaskContextInput>) => TaskServiceContext;
	cleanup: () => Promise<void>;
}

export function createRemoteSandbox(): RemoteSandbox {
	const sandbox = createSharedRegistrySandbox();
	const globalConfigDir = path.join(sandbox.root, 'global');
	const contexts: TaskServiceContext[] = [];
	return {
		env: sandbox.env,
		project: async (name, config) => {
			await sandbox.register(name, sandbox.dir(name));
			if (config === undefined) return;
			const file = ownConfigFile(resolveProjectReference(name, sandbox.env).storage);
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, config);
		},
		open: (name, extra = {}) => {
			const resolved = resolveProjectReference(name, sandbox.env);
			const ctx = openTaskContext({
				storage: resolved.storage,
				globalConfigDir,
				project: { id: resolved.id, name: resolved.name, path: resolved.path },
				env: sandbox.env,
				...extra,
			});
			contexts.push(ctx);
			return ctx;
		},
		cleanup: async () => {
			for (const ctx of contexts.splice(0)) await ctx.dispose?.();
			sandbox.cleanup();
		},
	};
}
