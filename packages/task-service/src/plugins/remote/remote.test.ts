import * as path from 'node:path';
import {
	LOCAL_CAPABILITIES,
	TaskConflictError,
	TaskNotFoundError,
	UnsupportedByBackendError,
} from '@wadeck-app/task-core';
import type { TaskBackend } from '@wadeck-app/task-core';
import { setKey } from '@wadeck-app/project-sdk';

import { describeError } from '../../describeError.js';
import { createRemoteSandbox, remoteTo } from '../../testing/remoteSandbox.js';
import type { RemoteSandbox } from '../../testing/remoteSandbox.js';
import { resolveProjectReference } from '../../projects/resolveProject.js';
import { createStorageInstance } from '../../storage/storageInstance.js';
import { showStorage } from '../../storage/storageReport.js';
import { resolveStorage } from '../../storage/storageResolve.js';
import { addComment } from '../../tasks/write/comments.js';
import { withTaskKey } from '../../tasks/shared/taskKey.js';
import { syncLabels } from '../../tasks/settings/syncLabels.js';
import { createTask } from '../../tasks/write/createTask.js';
import { setStatus } from '../../tasks/write/setStatus.js';
import { createBuiltinRegistry } from '../builtinPlugins.js';
import type { StoragePlugin, TaskPluginRegistry } from '../kinds.js';
import { PeerUnreachableError, RemoteFailedError, RemoteHopLimitError } from './transport.js';

let sandbox: RemoteSandbox;
beforeEach(() => {
	sandbox = createRemoteSandbox();
});
afterEach(() => sandbox.cleanup());

async function caught(promise: Promise<unknown>): Promise<Error> {
	return promise.then(
		() => {
			throw new Error('expected a failure');
		},
		(error: unknown) => error as Error
	);
}

/** A registry with a storage `fake` whose backend is given by the test. */
function registryWithFake(backend: () => TaskBackend, capabilities = LOCAL_CAPABILITIES): TaskPluginRegistry {
	const registry = createBuiltinRegistry();
	const fake: StoragePlugin = {
		extensionPoint: 'storage',
		backendKind: 'local',
		capabilities,
		fillTechniques: {},
		validate: () => undefined,
		describe: () => ({ summary: 'fake', options: {}, snippet: 'storage: { type: fake }' }),
		create: () =>
			Promise.resolve({
				backend: backend(),
				describe: () => [],
				check: () => Promise.resolve([]),
				takeNotices: () => [{ kind: 'stale' as const, text: 'served from the cache' }],
				dispose: () => Promise.resolve(),
			}),
	};
	registry.register('plugins.fake.default', fake, ['fake']);
	return registry;
}

describe('remote: operations run on the peer project', () => {
	beforeEach(async () => {
		await sandbox.project('beta');
		await sandbox.project('alpha', remoteTo('beta'));
	});

	it('a task created here is stored in the peer, and read back from both', async () => {
		const { task } = await createTask(sandbox.open('alpha'), { title: 'Shared' });

		expect((await sandbox.open('beta').store.get(task.id)).title).toBe('Shared');
		expect((await sandbox.open('alpha').store.list()).map(t => t.id)).toEqual([task.id]);
	});

	it('events are raised exactly once, by the caller, with its own project', async () => {
		const ctx = sandbox.open('alpha');
		const created = await createTask(ctx, { title: 'Events' });
		const moved = await setStatus(ctx, { id: created.task.id, status: 'done' });

		expect(created.events.map(e => e.name)).toEqual(['onTaskCreated']);
		expect(created.events[0]!.payload.taskProjectName).toBe('alpha');
		expect(moved.events.map(e => e.name)).toEqual(['onStatusChange']);
	});

	it('a domain error of the peer comes back unchanged', async () => {
		const ctx = sandbox.open('alpha');
		const missing = await caught(ctx.store.get('nope0000'));
		expect(missing).toBeInstanceOf(TaskNotFoundError);
		expect(missing.message).toBe('Task not found: nope0000');

		const { task } = await createTask(ctx, { title: 'Twice' });
		await setStatus(ctx, { id: task.id, status: 'done' });
		expect(await caught(setStatus(ctx, { id: task.id, status: 'done' }))).toBeInstanceOf(TaskConflictError);
	});

	it('refuses attachments before anything is sent', async () => {
		const ctx = sandbox.open('alpha');
		const { task } = await createTask(ctx, { title: 'Files' });
		const attachments = [{ name: 'a.png', mimeType: 'image/png', bytes: new Uint8Array([1]) }];

		const error = await caught(addComment(ctx, { id: task.id, text: 'x', attachments }));

		expect(error).toBeInstanceOf(UnsupportedByBackendError);
		expect((error as UnsupportedByBackendError).backendKind).toBe('remote');
		expect((await sandbox.open('beta').store.get(task.id)).comments).toBeUndefined();
	});

	it('files kept with a task on the peer are left out and said so', async () => {
		const beta = sandbox.open('beta');
		const { task } = await createTask(beta, {
			title: 'Has a file',
			attachments: [{ name: 'a.png', mimeType: 'image/png', bytes: new Uint8Array([1]) }],
		});
		const ctx = sandbox.open('alpha');

		expect((await ctx.store.get(task.id)).attachments).toBeUndefined();
		expect(ctx.takeNotices!()).toEqual([
			{
				kind: 'ignored',
				text: `task ${task.id} has 1 file(s) kept on the peer "beta": the remote storage does not carry them (see them with: task show ${task.id} -p beta)`,
			},
		]);
	});

	it('storage check reports the peer and its tasks, describe names peer and transport', async () => {
		const ctx = sandbox.open('alpha');
		const instance = await ctx.openStorageInstance!();

		expect(instance.describe()).toEqual(['peer: beta', 'transport: local']);
		expect(await instance.check()).toEqual([
			{ name: 'peer', status: 'ok', text: '"beta" answers over the local transport (0 tasks)' },
		]);
	});
});

describe('remote: the peer cannot be reached or fails', () => {
	it('an unknown peer is unreachable, never a success, with the fix', async () => {
		await sandbox.project('alpha', remoteTo('ghost'));

		const error = await caught(createTask(sandbox.open('alpha'), { title: 'Lost' }));

		expect(error).toBeInstanceOf(PeerUnreachableError);
		expect(error.message).toContain('"ghost"');
		expect(error.message).toContain('nothing was sent');
		expect(describeError(error)).toMatchObject({ kind: 'unavailable', hint: expect.stringContaining('peer') });
		const instance = await sandbox.open('alpha').openStorageInstance!();
		expect(await instance.check()).toMatchObject([{ name: 'peer', status: 'error', fix: expect.any(String) }]);
	});

	it('a peer whose config is broken is unreachable and the reason names it', async () => {
		await sandbox.project('beta', 'storage: { type: nothing }\n');
		await sandbox.project('alpha', remoteTo('beta'));

		const error = await caught(sandbox.open('alpha').store.list());

		expect(error).toBeInstanceOf(PeerUnreachableError);
		expect(error.message).toContain('unknown storage plugin "nothing"');
	});

	it('an unclassified failure of the peer is RemoteFailedError with its text', async () => {
		await sandbox.project('beta', 'storage: { type: fake }\n');
		await sandbox.project('alpha', remoteTo('beta'));
		const registry = registryWithFake(
			() =>
				({
					capabilities: LOCAL_CAPABILITIES,
					list: () => Promise.reject(new Error('disk on fire')),
				}) as unknown as TaskBackend
		);

		const error = await caught(sandbox.open('alpha', { registry }).store.list());

		expect(error).toBeInstanceOf(RemoteFailedError);
		expect(error.message).toBe('"list" failed on the peer "beta": disk on fire');
		expect(describeError(error).hint).toContain('beta');
	});

	it('capabilities are the peer’s, its refusals come back unchanged and its notices are kept', async () => {
		const restricted = { ...LOCAL_CAPABILITIES, labels: false, imposedStamps: false };
		await sandbox.project('store');
		await sandbox.project('beta', 'storage: { type: fake }\n');
		await sandbox.project('alpha', remoteTo('beta'));
		const inner = sandbox.open('store').store;
		const refusing = new Proxy(inner, {
			get(target, property) {
				if (property === 'capabilities') return restricted;
				if (property === 'addLabel') {
					return () =>
						Promise.reject(new UnsupportedByBackendError('local', 'labels', 'labels', 'No labels here.'));
				}
				return Reflect.get(target, property) as unknown;
			},
		});
		const registry = registryWithFake(() => refusing, restricted);
		const ctx = sandbox.open('alpha', { registry });
		const { task } = await createTask(ctx, { title: 'Restricted' });

		const error = await caught(ctx.store.addLabel(task.id, 'x'));

		expect(ctx.store.capabilities).toMatchObject({ labels: false, imposedStamps: false });
		expect(error).toBeInstanceOf(UnsupportedByBackendError);
		expect((error as UnsupportedByBackendError).capability).toBe('labels');
		expect(ctx.takeNotices!()).toContainEqual({ kind: 'stale', text: 'served from the cache' });
	});
});

describe('remote: chains and loops', () => {
	it('a chain A -> B -> C -> D -> E -> F (5 hops) works', async () => {
		await sandbox.project('f');
		for (const [name, peer] of [
			['e', 'f'],
			['d', 'e'],
			['c', 'd'],
			['b', 'c'],
			['a', 'b'],
		] as const) {
			await sandbox.project(name, remoteTo(peer));
		}

		const { task } = await createTask(sandbox.open('a'), { title: 'Far' });

		expect((await sandbox.open('f').store.get(task.id)).title).toBe('Far');
	});

	it('the 6th hop is refused with the chain and the fix', async () => {
		await sandbox.project('a', remoteTo('b'));
		await sandbox.project('b', remoteTo('c'));
		await sandbox.project('c', remoteTo('a'));

		const error = await caught(createTask(sandbox.open('a'), { title: 'Around' }));

		expect(error).toBeInstanceOf(RemoteHopLimitError);
		expect(error.message).toContain('a -> b -> c -> a -> b -> c -> a');
		expect(error.message).toContain('5');
		expect(describeError(error)).toMatchObject({
			kind: 'invalid',
			hint: expect.stringContaining('storage.options.peer'),
		});
	});
});

describe('remote: what goes around the operations', () => {
	beforeEach(async () => {
		await sandbox.project('beta');
		await sandbox.project('alpha', remoteTo('beta'));
	});

	it('a predicate prunes the tree like on the peer: a match keeps its ancestors', async () => {
		const ctx = sandbox.open('alpha');
		const parent = (await createTask(ctx, { title: 'Parent' })).task;
		const child = (await createTask(ctx, { title: 'Keep me', parent: parent.id })).task;
		await createTask(ctx, { title: 'Drop me' });
		const predicate = (task: { title: string }): boolean => task.title === 'Keep me';

		const forest = await ctx.store.getForest({ predicate });

		expect(forest).toEqual(await sandbox.open('beta').store.getForest({ predicate }));
		expect(forest.map(node => [node.id, node.children.map(c => c.id)])).toEqual([[parent.id, [child.id]]]);
	});

	it('sync-labels is refused by the peer storage, not by the wrapper', async () => {
		const error = await caught(syncLabels(sandbox.open('alpha'), {}));

		expect(error).toBeInstanceOf(UnsupportedByBackendError);
		expect((error as UnsupportedByBackendError).backendKind).toBe('local');
	});

	it('fresh reads reach the peer', async () => {
		const ctx = sandbox.open('alpha');

		expect(await ctx.openFresh!().store.list()).toEqual([]);
	});

	it('storage show prints the table as the most the peer can offer, without opening it', () => {
		const resolved = resolveProjectReference('alpha', sandbox.env);

		const report = showStorage({
			storage: resolved.storage,
			project: { name: 'alpha' },
			registry: createBuiltinRegistry(),
			env: sandbox.env,
		});

		expect(report.capabilities).toContainEqual({
			capability: 'labels',
			state: 'partial',
			detail: expect.stringContaining('the storage of the peer decides'),
		});
	});

	it('a keyed create that never reached the peer can be repeated with the same key', async () => {
		await sandbox.project('gamma', remoteTo('later'));
		const key = 'retry-key-1';
		const first = await caught(createTask(sandbox.open('gamma'), { title: 'Once' }, { idempotencyKey: key }));
		await sandbox.project('later');

		const second = await createTask(sandbox.open('gamma'), { title: 'Once' }, { idempotencyKey: key });

		expect(first).toBeInstanceOf(PeerUnreachableError);
		expect(second.duplicate).toBe(false);
	});

	it('logs one line for a failed call, naming operation, peer, hop and outcome', async () => {
		await sandbox.project('delta', remoteTo('ghost'));
		const lines: string[] = [];
		const resolved = resolveStorage(
			{ type: 'remote', fidelity: 'strict', options: { peer: 'ghost', transport: { type: 'local' } }, fills: {} },
			'/c.yml',
			createBuiltinRegistry()
		);
		const instance = await createStorageInstance(resolved, {
			source: '/c.yml',
			statuses: [],
			types: [],
			project: { name: 'delta' },
			tasksDir: '/unused',
			dataDir: '/unused',
			writeFile: () => {},
			env: {},
			fidelity: 'strict',
			fills: {},
			log: (level, message) => lines.push(`${level} ${message}`),
			openPeer: () => Promise.reject(new Error('no such project')),
		});

		await caught(instance.backend.list());
		await instance.dispose();

		expect(lines).toEqual([
			expect.stringMatching(
				/^warn remote: capabilities -> ghost hop 1: unreachable: no such project \(\d+ ms\)$/
			),
		]);
	});
});

describe('a local project loads no transport', () => {
	it('never creates one', async () => {
		await sandbox.project('alone');
		const registry = createBuiltinRegistry();
		const create = vi.spyOn(registry.lookup('local', 'transport'), 'create');

		await createTask(sandbox.open('alone', { registry }), { title: 'Here' });

		expect(create).not.toHaveBeenCalled();
	});
});

describe('remote: KEY-n is the key of the project that holds the tasks', () => {
	const keyed = async (peerKey: string | undefined) => {
		await sandbox.project('beta');
		await sandbox.project('alpha', remoteTo('beta'));
		const registryDir = path.join(sandbox.env['XDG_CONFIG_HOME']!, 'project');
		if (peerKey !== undefined) await setKey(registryDir, 'beta', peerKey);
		const alpha = resolveProjectReference('alpha', sandbox.env);
		return sandbox.open('alpha', { project: { id: alpha.id, name: 'alpha', key: 'ALPHA' } });
	};

	it('a keyed peer: its KEY-n is a reference here, and tasks are named by it', async () => {
		const ctx = await keyed('BETA');
		const { task, events } = await createTask(ctx, { title: 'keyed' });

		expect(events[0]!.payload).toMatchObject({ taskKey: 'BETA-1' });
		expect(withTaskKey(ctx, await ctx.store.get(task.id)).taskKey).toBe('BETA-1');
		await setStatus(ctx, { id: 'beta-1', status: 'done' });
		expect((await ctx.store.get(task.id)).status).toBe('done');
	});

	it('a peer without a key: tasks keep their id, the key of this project names none of them', async () => {
		const ctx = await keyed(undefined);
		const { task } = await createTask(ctx, { title: 'plain' });

		expect(withTaskKey(ctx, await ctx.store.get(task.id)).taskKey).toBe(task.id);
		await expect(setStatus(ctx, { id: 'ALPHA-1', status: 'done' })).rejects.toThrow(TaskNotFoundError);
	});
});
