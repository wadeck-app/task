import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openResolvedProject } from '../context/openContext.js';
import { resolveProject } from '../projects/resolveProject.js';
import type { ResolvedProject } from '../projects/resolveProject.js';
import { startTaskServer } from '../server/taskServer.js';
import type { RunningTaskServer } from '../server/taskServer.js';
import { ownConfigFile } from '../projects/storage.js';
import { createSharedRegistrySandbox } from '../testing/testHelpers.js';
import type { SharedRegistrySandbox } from '../testing/testHelpers.js';
import type { EventDelivery, TaskEvent } from '../events/events.js';
import { MigrationRefusedError } from './migrateErrors.js';
import { migrateProjects } from './migrateProjects.js';
import type { MigrateProjectsInput } from './migrateProjects.js';
import { DEFAULT_MIGRATION_OPTIONS } from './migrateTypes.js';
import type { MigrationOptions } from './migrateTypes.js';

// task migrate with a REMOTE side: local -> remote and remote -> local, over a real task serve in this process. The engine is the one
// tested in migrateRun.test.ts; here the point is that the remote backend is a first-class side (read, write, markers, read-back, resume)
// and that the events stay the server's business.
const TOKEN = 'migrate-remote-token-0123456789';
const TOKEN_VARIABLE = 'TASK_MIGRATE_REMOTE_TOKEN';
const STATUSES_CONFIG = `statuses:
    - backlog
    - in-progress
    - { name: done, terminal: true }
`;

let sandbox: SharedRegistrySandbox;
let server: RunningTaskServer | undefined;
let serverEvents: TaskEvent[];
let serverOutcome: (event: TaskEvent) => EventDelivery;

beforeEach(() => {
	sandbox = createSharedRegistrySandbox();
	serverEvents = [];
	serverOutcome = () => ({ delivered: true });
});

afterEach(async () => {
	await server?.close();
	server = undefined;
	sandbox.cleanup();
});

const global = (): string => path.join(sandbox.root, 'global');

async function project(name: string, config = ''): Promise<ResolvedProject> {
	const dir = sandbox.dir(name);
	const added = await sandbox.register(name, dir);
	const resolved = resolveProject({ cwd: dir, projectRef: added.id, env: sandbox.env });
	fs.mkdirSync(path.dirname(ownConfigFile(resolved.storage)), { recursive: true });
	fs.writeFileSync(ownConfigFile(resolved.storage), STATUSES_CONFIG + config);
	return resolved;
}

/** A project whose tasks live behind a task serve started here, and the client project that points at it. */
async function remotePair(): Promise<{ served: ResolvedProject; client: ResolvedProject }> {
	const served = await project('served');
	server = await startTaskServer({
		ctx: openResolvedProject(served, global(), { env: sandbox.env }),
		token: TOKEN,
		failedAuthDelayMs: 0,
		eventSink: {
			deliver: event => {
				serverEvents.push(event);
				return Promise.resolve(serverOutcome(event));
			},
		},
	});
	const client = await project('client', clientConfig(server.url));
	return { served, client };
}

function clientConfig(url: string): string {
	return `strategy:
    type: remote
    options:
        transport:
            type: plain-http
            options:
                url: ${url}
                tokenEnv: ${TOKEN_VARIABLE}
                timeoutSeconds: 5
`;
}

function migrate(
	from: ResolvedProject,
	to: ResolvedProject,
	options: Partial<MigrationOptions> = {},
	extra: Partial<MigrateProjectsInput> = {}
) {
	return migrateProjects({
		from,
		to,
		options: { ...DEFAULT_MIGRATION_OPTIONS, ...options },
		resumeCommand: 'task migrate --resume',
		globalConfigDir: global(),
		env: { ...sandbox.env, [TOKEN_VARIABLE]: TOKEN },
		...extra,
	});
}

async function seed(from: ResolvedProject): Promise<void> {
	const ctx = openResolvedProject(from, global(), { env: { ...sandbox.env, [TOKEN_VARIABLE]: TOKEN } });
	const epic = await ctx.store.create({ title: 'Epic', status: 'backlog' });
	const child = await ctx.store.create({ title: 'Child', status: 'backlog', parentId: epic.id });
	await ctx.store.addLabel(epic.id, 'planning');
	await ctx.store.setType(child.id, 'bug');
	await ctx.store.updateStatus(child.id, 'in-progress');
	const shipped = await ctx.store.create({ title: 'Shipped', status: 'done' });
	await ctx.store.addLink(child.id, 'blockedBy', shipped.id);
	await ctx.store.addComment(epic.id, 'a note', { author: 'ann' });
	await ctx.dispose?.();
}

async function titlesOf(resolved: ResolvedProject): Promise<string[]> {
	const ctx = openResolvedProject(resolved, global(), { env: { ...sandbox.env, [TOKEN_VARIABLE]: TOKEN } });
	const titles = (await ctx.store.list()).map(task => task.title).sort();
	await ctx.dispose?.();
	return titles;
}

describe('local to remote', () => {
	it('copies every task to the server, verifies by reading it back, and writes its journal on THIS machine', async () => {
		const { served, client } = await remotePair();
		const from = await project('old');
		await seed(from);

		const result = await migrate(from, client, { allowLoss: ['history', 'created-at'] });

		expect(result.status).toBe('completed');
		expect(result.to).toMatchObject({ id: client.id, kind: 'remote' });
		expect(result.verification?.mismatches ?? []).toEqual([]);
		expect(await titlesOf(served)).toEqual(['Child', 'Epic', 'Shipped']);
		expect(result.journal).toBe(path.join(client.storage.dataDir, `migrate-journal-${from.id}-${client.id}.json`));
		expect(fs.existsSync(result.journal)).toBe(true);
		// The server holds the structure, the comment with its author and the marker.
		const ctx = openResolvedProject(served, global());
		const tasks = await ctx.store.getMany((await ctx.store.list()).map(task => task.id));
		const child = tasks.find(task => task.title === 'Child')!;
		const epic = tasks.find(task => task.title === 'Epic')!;
		expect(child.parentId).toBe(epic.id);
		expect(child.status).toBe('in-progress');
		expect(child.type).toBe('bug');
		expect(child.links).toHaveLength(1);
		expect(epic.comments?.[0]?.author).toBe('ann');
		expect(epic.comments?.[0]?.text).toContain('a note');
		expect(epic.meta?.['migratedFrom']).toMatch(new RegExp(`^${from.id}/`));
		await ctx.dispose?.();
	});

	it('a second run creates nothing and writes nothing (the markers on the server are recognised)', async () => {
		const { client } = await remotePair();
		const from = await project('old');
		await seed(from);
		await migrate(from, client, { allowLoss: ['history', 'created-at'] });
		const eventsBefore = serverEvents.length;

		const again = await migrate(from, client, { allowLoss: ['history', 'created-at'] });

		expect(again.status).toBe('completed');
		expect(again.counts.created).toBe(0);
		expect(serverEvents.length).toBe(eventsBefore);
	});

	it('raises no event per task on the server, and none of its own for a remote target (the server decides what it raises)', async () => {
		const { client } = await remotePair();
		const from = await project('old');
		await seed(from);

		const result = await migrate(from, client, { allowLoss: ['history', 'created-at'] });

		expect(serverEvents).toEqual([]);
		expect(result.events).toEqual([]);
		expect(result.warnings.join('\n')).toContain('raised by its server');
		expect(result.warnings.join('\n')).toContain('onTasksMigrated');
	});

	it('with --emit-events the SERVER raises the per-task events, and the client hands none to its own queue', async () => {
		const { client } = await remotePair();
		const from = await project('old');
		await seed(from);

		const result = await migrate(from, client, { allowLoss: ['history', 'created-at'], emitEvents: true });

		expect(serverEvents.filter(event => event.name === 'onTaskCreated')).toHaveLength(3);
		expect(
			serverEvents.every(event => (event.payload as { taskProjectName: string }).taskProjectName === 'served')
		).toBe(true);
		expect(result.events).toEqual([]);
	});

	it('a target on the same server as the source is refused: it is the same storage', async () => {
		const { client } = await remotePair();
		const other = await project('other-client', clientConfig(server!.url));

		const error = await migrate(client, other).catch((e: unknown) => e);

		expect(error).toBeInstanceOf(MigrationRefusedError);
		expect((error as Error).message).toContain('are the same repository');
		expect((error as Error).message).toContain(`remote http://127.0.0.1:${server!.port}`);
	});

	it('stops with the typed error and the resume command when the server goes away, and resumes to completion', async () => {
		const { client, served } = await remotePair();
		const from = await project('old');
		await seed(from);
		const allowLoss = ['history', 'created-at'];
		let created = 0;
		const first = await migrate(
			from,
			client,
			{ allowLoss },
			{
				onProgress: progress => {
					// The server stops answering after the second task: the run must stop there, not go on or hang.
					if (progress.stage === 'create' && progress.action === 'created' && ++created === 2)
						void server!.close();
				},
			}
		);

		expect(first.status).toBe('failed');
		expect(first.failure?.message).toContain('Cannot reach');
		expect(first.failure?.hint).toContain('task serve');
		expect(first.resumeCommand).toBe('task migrate --resume');

		// The server comes back (another port): the client config points at it, and the same migration finishes what was left.
		server = await startTaskServer({
			ctx: openResolvedProject(served, global(), { env: sandbox.env }),
			token: TOKEN,
			failedAuthDelayMs: 0,
		});
		fs.writeFileSync(ownConfigFile(client.storage), STATUSES_CONFIG + clientConfig(server.url));

		const finished = await migrate(from, client, { allowLoss, resume: true });

		expect(finished.status).toBe('completed');
		expect(await titlesOf(served)).toEqual(['Child', 'Epic', 'Shipped']);
	});
});

describe('priority and assignee (protocol 2)', () => {
	async function seedFields(from: ResolvedProject): Promise<void> {
		const ctx = openResolvedProject(from, global(), { env: { ...sandbox.env, [TOKEN_VARIABLE]: TOKEN } });
		const urgent = await ctx.store.create({ title: 'Urgent one', status: 'backlog' });
		await ctx.store.setPriority!(urgent.id, 'urgent');
		await ctx.store.setAssignee!(urgent.id, 'ann');
		const held = await ctx.store.create({ title: 'Held one', status: 'backlog' });
		await ctx.store.claim!(held.id, {
			assignee: 'bob',
			now: new Date().toISOString(),
			leaseUntil: new Date(Date.now() + 3_600_000).toISOString(),
		});
		await ctx.store.create({ title: 'Plain one', status: 'backlog' });
		await ctx.dispose?.();
	}

	async function fieldsOf(
		resolved: ResolvedProject
	): Promise<Record<string, { priority?: string; assignee?: string; leaseUntil?: string }>> {
		const ctx = openResolvedProject(resolved, global(), { env: { ...sandbox.env, [TOKEN_VARIABLE]: TOKEN } });
		const tasks = await ctx.store.getMany((await ctx.store.list()).map(task => task.id));
		await ctx.dispose?.();
		return Object.fromEntries(
			tasks.map(task => [
				task.title,
				{
					...(task.priority === undefined ? {} : { priority: task.priority }),
					...(task.assignee === undefined ? {} : { assignee: task.assignee }),
					...(task.leaseUntil === undefined ? {} : { leaseUntil: task.leaseUntil }),
				},
			])
		);
	}

	it('keeps priority and assignee from a local project to a remote one and back, and never a lease (the claim is not migrated)', async () => {
		const { served, client } = await remotePair();
		const from = await project('old');
		await seedFields(from);

		const dry = await migrate(from, client, { dryRun: true });
		// The lease is the one field-related loss left: neither priority nor assignee is lost on a remote target any more.
		expect(dry.losses.map(row => row.kind)).toContain('lease');
		expect(dry.losses.map(row => row.kind)).not.toContain('priority');
		expect(dry.losses.map(row => row.kind)).not.toContain('assignee');
		const result = await migrate(from, client, { allowLoss: ['history', 'created-at', 'lease'] });

		expect(result.status).toBe('completed');
		expect(result.verification?.mismatches ?? []).toEqual([]);
		expect(await fieldsOf(served)).toEqual({
			'Urgent one': { priority: 'urgent', assignee: 'ann' },
			'Held one': { assignee: 'bob' },
			'Plain one': {},
		});

		const back = await project('mirror');
		await migrate(client, back, { allowLoss: ['history', 'created-at'] });
		expect(await fieldsOf(back)).toEqual({
			'Urgent one': { priority: 'urgent', assignee: 'ann' },
			'Held one': { assignee: 'bob' },
			'Plain one': {},
		});
	});

	it('asks the server to raise no event for the priority and assignee it writes (a migration), unless --emit-events', async () => {
		const { client } = await remotePair();
		const from = await project('old');
		await seedFields(from);

		await migrate(from, client, { allowLoss: ['history', 'created-at', 'lease'] });

		expect(serverEvents.map(event => event.name)).not.toContain('onTaskPriorityChanged');
		expect(serverEvents.map(event => event.name)).not.toContain('onTaskAssigneeChanged');
		expect(serverEvents).toEqual([]);
	});

	it('with --emit-events the server raises them, and the client raises none of its own', async () => {
		const { client } = await remotePair();
		const from = await project('old');
		await seedFields(from);

		const result = await migrate(from, client, { allowLoss: ['history', 'created-at', 'lease'], emitEvents: true });

		expect(serverEvents.map(event => event.name)).toEqual(
			expect.arrayContaining(['onTaskPriorityChanged', 'onTaskAssigneeChanged'])
		);
		expect(result.events).toEqual([]);
	});
});

describe('remote to local', () => {
	it('reads every task from the server and copies it into a local project, then a second run changes nothing', async () => {
		const { served, client } = await remotePair();
		await seed(served);
		const to = await project('mirror');

		const result = await migrate(client, to, { allowLoss: ['history', 'created-at'] });
		const again = await migrate(client, to, { allowLoss: ['history', 'created-at'] });

		expect(result.status).toBe('completed');
		expect(result.from).toMatchObject({ id: client.id, kind: 'remote' });
		expect(await titlesOf(to)).toEqual(['Child', 'Epic', 'Shipped']);
		expect(again.counts.created).toBe(0);
		// The source is only read: the server's tasks are untouched and raised nothing.
		expect(serverEvents.filter(event => event.name !== 'onTaskCreated')).toEqual([]);
		expect(await titlesOf(served)).toEqual(['Child', 'Epic', 'Shipped']);
	});

	it('an unreachable server as the source is an error that names the address, and the target is untouched', async () => {
		const { client } = await remotePair();
		const url = server!.url;
		await server!.close();
		const to = await project('mirror');

		const error = await migrate(client, to).catch((e: unknown) => e);

		expect((error as Error).message).toContain(new URL(url).host);
		expect(await titlesOf(to)).toEqual([]);
	});
});
