// Test support of the `allowlist-distribute` storage: a disposable registry and a fake of the delivering layer that applies each
// message with the real actor use cases on this node. No process, no daemon, no clock.
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { MachineReport } from '@wadeck-app/task-core';
import { messageAttachment, parseActorCommand } from '@wadeck-app/task-core';

import { classifyActorFailure } from '../actor/actorFailure.js';
import { parseActorInput } from '../actor/actorInput.js';
import { findActorProject, openWrappedStorage } from '../actor/actorProject.js';
import { applyActorOperation } from '../actor/applyOperation.js';
import type { TaskServiceContext } from '../context/context.js';
import { openTaskContext } from '../context/openContext.js';
import type { OpenTaskContextInput } from '../context/openContext.js';
import type { DistributionClient, DistributionMessage, Submission } from '../plugins/builtinPlugins.js';
import type { CheckLine } from '../plugins/kinds.js';
import { createBuiltinRegistry } from '../plugins/builtinPlugins.js';
import { resolveProjectReference } from '../projects/resolveProject.js';
import { ownConfigFile } from '../projects/storage.js';
import { createSharedRegistrySandbox } from './testHelpers.js';

export const DISTRIBUTED = 'storage:\n    type: allowlist-distribute\n    options:\n        storage: { type: local }\n';

export interface FakeNetwork extends DistributionClient {
	sent: DistributionMessage[];
	/** What the next submissions do instead of applying: answer these machines (nothing applied), or throw. */
	answer: MachineReport[] | Error | undefined;
	/** Machines reported besides this node. */
	others: MachineReport[];
	/** The daemon says which entry is this machine (false: an older one). */
	self: boolean;
	/** What the actor queue of this machine shows. */
	queues: CheckLine[];
	/** What the delivering layer warns about each submission. */
	warnings: string[];
	/** Runs before the actor applies: a write of someone else that is earlier in the log. */
	beforeApply: (() => Promise<void>) | undefined;
	/** Runs after the actor applied and before the answer: a later write of someone else. */
	afterApply: (() => Promise<void>) | undefined;
}

export function fakeNetwork(env: NodeJS.ProcessEnv): FakeNetwork {
	let count = 0;
	const network: FakeNetwork = {
		sent: [],
		answer: undefined,
		others: [],
		self: false,
		warnings: [],
		queues: [],
		afterApply: undefined,
		beforeApply: undefined,
		queueWarnings: () => Promise.resolve(network.queues),
		check: () => [{ name: 'client', status: 'ok', text: 'fake' }],
		async submit(message, { wait, onSubmitted, onWarning }): Promise<Submission> {
			network.sent.push(message);
			const id = `message-${String(++count).padStart(4, '0')}`;
			onSubmitted?.(id);
			for (const warning of network.warnings) onWarning?.(warning);
			if (!wait) return { kind: 'submitted', id };
			const { answer } = network;
			if (answer instanceof Error) throw answer;
			if (answer !== undefined) return { kind: 'answered', id, complete: true, machines: answer };
			await network.beforeApply?.();
			const command = parseActorCommand(message.command)!;
			const lookup = findActorProject(command.project, env);
			if (lookup.kind !== 'found') throw new Error(`the fake network has no project ${command.project}`);
			let own: MachineReport = { machine: 'alpha', state: 'applied' };
			try {
				const ctx = openWrappedStorage(lookup.project, env);
				try {
					await applyActorOperation(
						ctx,
						parseActorInput(command.operation, message.stdin, message.files?.map(messageAttachment) ?? []),
						{
							stamp: {
								id,
								at: new Date(1_800_000_000_000 + count * 1000).toISOString(),
								author: 'alpha',
							},
							...(command.configHash === undefined ? {} : { senderConfigHash: command.configHash }),
							beforeFirstWrite: () => undefined,
						}
					);
				} finally {
					await ctx.dispose?.();
				}
			} catch (error) {
				const failure = classifyActorFailure(error);
				own = {
					machine: 'alpha',
					state: failure.result === 'refused' ? 'refused' : 'failed',
					reason: failure.reason,
				};
			}
			await network.afterApply?.();
			if (network.self) own = { ...own, self: true };
			return { kind: 'answered', id, complete: true, machines: [own, ...network.others] };
		},
	};
	return network;
}

export interface DistributionSandbox {
	env: NodeJS.ProcessEnv;
	network: FakeNetwork;
	/** Registers a project; `config` is its own config.yml. */
	project: (name: string, config?: string) => Promise<void>;
	configFile: (name: string) => string;
	writeConfig: (name: string, config: string) => void;
	open: (name: string, extra?: Partial<OpenTaskContextInput>) => TaskServiceContext;
	cleanup: () => Promise<void>;
}

export function createDistributionSandbox(): DistributionSandbox {
	const sandbox = createSharedRegistrySandbox();
	const globalConfigDir = path.join(sandbox.root, 'global');
	const contexts: TaskServiceContext[] = [];
	const network = fakeNetwork(sandbox.env);
	const configFile = (name: string): string => ownConfigFile(resolveProjectReference(name, sandbox.env).storage);
	const writeConfig = (name: string, config: string): void => {
		fs.mkdirSync(path.dirname(configFile(name)), { recursive: true });
		fs.writeFileSync(configFile(name), config);
	};
	return {
		env: sandbox.env,
		network,
		configFile,
		writeConfig,
		project: async (name, config) => {
			await sandbox.register(name, sandbox.dir(name));
			if (config !== undefined) writeConfig(name, config);
		},
		open: (name, extra = {}) => {
			const resolved = resolveProjectReference(name, sandbox.env);
			const ctx = openTaskContext({
				storage: resolved.storage,
				globalConfigDir,
				project: { id: resolved.id, name: resolved.name, key: resolved.key, path: resolved.path },
				env: sandbox.env,
				registry: createBuiltinRegistry({ distributionClient: network }),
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
