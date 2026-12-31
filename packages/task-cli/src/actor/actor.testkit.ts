// Test harness of the actor: in-memory streams, a recording event sink, disposable registered projects. No process, no clock.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { PassThrough } from 'node:stream';

import { ownConfigFile } from '@wadeck-app/task-service';
import type { EventSink, TaskEvent, TaskServiceContext } from '@wadeck-app/task-service';

import { registerTestProject } from '../tests/testHelpers.js';
import type { RegisteredTestProject } from '../tests/testHelpers.js';
import { openWrappedStorage, runActor } from './runActor.js';
import type { ActorDeps } from './runActor.js';

/** Seconds since the epoch, as the delivering daemon sends them. */
export const AT = 1_800_000_000;

export interface Sent {
	id: string;
	operation: string;
	input?: unknown;
	/** Replaces `JSON.stringify(input)`. */
	stdin?: string;
	command?: string;
	at?: number;
	redelivery?: boolean;
	catchup?: boolean;
	attachments?: { name: string; size: number; sha256: string; path: string }[];
}

export interface Answer {
	id: string;
	result: string;
	reason: string;
}

export interface Harness {
	project: RegisteredTestProject;
	events: TaskEvent[];
	logs: string[];
	lines: string[];
	configDir: string;
	send(message: Sent, deps?: Partial<ActorDeps>): Promise<Answer>;
	/** Every stored file of the project, by relative path (the node's own warnings file apart: it holds no task). */
	snapshot(): Record<string, string>;
	task(id: string): Record<string, unknown>;
}

export const OPTED_IN = 'storage:\n  type: allowlist-distribute\n  options:\n    storage:\n      type: local\n';

export async function harness(): Promise<Harness> {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-actor-'));
	const project = await registerTestProject(path.join(root, 'demo'));
	fs.appendFileSync(ownConfigFile(project.storage), OPTED_IN);
	const configDir = path.join(root, 'config');
	const events: TaskEvent[] = [];
	const logs: string[] = [];
	const lines: string[] = [];
	const sink: EventSink = {
		deliver: event => {
			events.push(JSON.parse(JSON.stringify(event)) as TaskEvent);
			return Promise.resolve({ delivered: true });
		},
	};

	// The log index of each message: increasing in the order first sent, unchanged at a redelivery.
	const indices = new Map<string, number>();

	const send = async (message: Sent, deps: Partial<ActorDeps> = {}): Promise<Answer> => {
		if (!indices.has(message.id)) indices.set(message.id, indices.size + 1);
		const input = new PassThrough();
		const written: string[] = [];
		input.end(
			`${JSON.stringify({
				v: 1,
				id: message.id,
				index: indices.get(message.id),
				actor: 'task',
				command: message.command ?? `task ${message.operation} -p ${project.name}`,
				stdin: message.stdin ?? JSON.stringify(message.input ?? {}),
				at: message.at ?? AT,
				author: 'machine-a',
				attempt: message.redelivery ? 2 : 1,
				redelivery: message.redelivery ?? false,
				catchup: message.catchup ?? false,
				...(message.attachments === undefined ? {} : { attachments: message.attachments }),
			})}\n`
		);
		await runActor({
			input,
			write: line => {
				written.push(line);
				return Promise.resolve();
			},
			log: line => logs.push(line),
			env: process.env,
			configDir,
			createSink: () => sink,
			openStorage: openWrappedStorage,
			...deps,
		});
		lines.push(...written);
		const answers = written.map(line => JSON.parse(line) as Record<string, string>);
		expect(answers[0]).toEqual({ v: 1, claim: message.id });
		return { id: answers[1]!['done']!, result: answers[1]!['result']!, reason: answers[1]!['reason'] ?? '' };
	};

	const snapshot = (): Record<string, string> => {
		const files: Record<string, string> = {};
		const walk = (dir: string): void => {
			if (!fs.existsSync(dir)) return;
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const file = path.join(dir, entry.name);
				if (entry.isDirectory()) walk(file);
				else if (entry.name !== 'distribution-state.json') files[path.relative(project.storage.dataDir, file).replaceAll('\\', '/')] = fs.readFileSync(file, 'utf8');
			}
		};
		walk(project.storage.dataDir);
		return files;
	};

	return {
		project,
		events,
		logs,
		lines,
		configDir,
		send,
		snapshot,
		task: id => JSON.parse(fs.readFileSync(path.join(project.tasksDir, `${id}.json`), 'utf8')) as Record<string, unknown>,
	};
}

export class Cut extends Error {}

/** The wrapped storage, dying right after its first write returned (the data is on disk, nothing else happened). */
export function cutAfterWrite(writes: readonly string[]): ActorDeps['openStorage'] {
	return (project, env) => {
		const ctx: TaskServiceContext = openWrappedStorage(project, env);
		const store = new Proxy(ctx.store, {
			get(target, property) {
				const value = Reflect.get(target, property) as unknown;
				if (typeof property !== 'string' || !writes.includes(property)) return value;
				return async (...args: unknown[]) => {
					await (value as (...a: unknown[]) => Promise<unknown>)(...args);
					throw new Cut('the process died');
				};
			},
		});
		return { ...ctx, store };
	};
}
