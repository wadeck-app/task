// Behaviour of the `remote` storage around the operations: config differences, migration, the envelope, logs and hints.
import * as path from 'node:path';

import type { TaskBackend } from '@wadeck-app/task-core';

import { describeError } from '../../describeError.js';
import { migrateProjects } from '../../migrate/run/migrateProjects.js';
import { DEFAULT_MIGRATION_OPTIONS } from '../../migrate/migrateTypes.js';
import { resolveProjectReference } from '../../projects/resolveProject.js';
import { createStorageInstance } from '../../storage/storageInstance.js';
import { resolveStorage } from '../../storage/storageResolve.js';
import { createRemoteSandbox, remoteTo } from '../../testing/remoteSandbox.js';
import type { RemoteSandbox } from '../../testing/remoteSandbox.js';
import { createTask } from '../../tasks/write/createTask.js';
import { attachFiles } from '../../tasks/write/taskAttachments.js';
import { createBuiltinRegistry } from '../builtinPlugins.js';
import type { StorageContext } from '../kinds.js';
import { RemoteEnvelopeError, receiveCall } from './transport.js';
import type { PeerHandle, PeerOpenOptions } from './transport.js';

const config = (statuses: string, rest = ''): string => `statuses: ${statuses}\n${rest}`;
const SAME = config('[todo, { name: done, terminal: true }]', 'types: [bug]\npriorities: [high, low]\n');
const OTHER = config('[todo, doing, { name: done, terminal: true }]', 'types: [chore]\npriorities: [low, high]\n');
const file = { name: 'a.png', mimeType: 'image/png', bytes: new Uint8Array([1]) };

let sandbox: RemoteSandbox;
beforeEach(() => {
	sandbox = createRemoteSandbox();
});
afterEach(() => sandbox.cleanup());

describe('remote: a peer configured otherwise is said loudly, never refused', () => {
	beforeEach(async () => {
		await sandbox.project('beta', SAME);
		await sandbox.project('alpha', OTHER + remoteTo('beta'));
	});

	const WARNING =
		'"alpha" and its peer "beta" do not have the same config: statuses (only here: doing); types (only here: chore; only on the peer: bug); priorities (here: low, high; on the peer: high, low). Writes are stored as given: make statuses, types and priorities in the config.yml of both projects identical';

	it('a write is stored and warns with the differences and the fix', async () => {
		const ctx = sandbox.open('alpha');

		const { task } = await createTask(ctx, { title: 'Stored anyway' });

		expect((await sandbox.open('beta').store.get(task.id)).title).toBe('Stored anyway');
		expect(ctx.takeNotices!()).toEqual([{ kind: 'config', text: WARNING }]);
		await ctx.store.addLabel(task.id, 'x');
		expect(ctx.takeNotices!()).toEqual([{ kind: 'config', text: WARNING }]);
	});

	it('a read says nothing', async () => {
		const ctx = sandbox.open('alpha');

		await ctx.store.list();

		expect(ctx.takeNotices!()).toEqual([]);
	});

	it('storage check shows a warn line with the differences', async () => {
		const instance = await sandbox.open('alpha').openStorageInstance!();

		const lines = await instance.check();

		expect(lines.map(line => [line.name, line.status])).toEqual([
			['peer', 'ok'],
			['peer-config', 'warn'],
		]);
		expect(lines[1]!.text).toContain('only on the peer: bug');
		expect(lines[1]!.fix).toContain('identical');
	});

	it('identical configs warn nothing', async () => {
		await sandbox.project('gamma', SAME + remoteTo('beta'));
		const ctx = sandbox.open('gamma');

		await createTask(ctx, { title: 'Quiet' });

		expect(ctx.takeNotices!()).toEqual([]);
	});
});

function migrate(from: string, to: string, allowLoss: string[] = []) {
	return migrateProjects({
		from: resolveProjectReference(from, sandbox.env),
		to: resolveProjectReference(to, sandbox.env),
		options: { ...DEFAULT_MIGRATION_OPTIONS, allowLoss, dryRun: true },
		resumeCommand: 'task migrate --resume',
		globalConfigDir: path.join(sandbox.env['XDG_CONFIG_HOME']!, 'global'),
		env: sandbox.env,
	});
}

describe('remote and task migrate', () => {
	beforeEach(async () => {
		await sandbox.project('beta', SAME);
		await sandbox.project('alpha', SAME + remoteTo('beta'));
		await sandbox.project('delta', SAME + remoteTo('alpha'));
		await sandbox.project('other', SAME);
	});

	it.each([
		['alpha', 'beta'],
		['beta', 'alpha'],
		['alpha', 'delta'],
		['delta', 'beta'],
	])('from %s to %s is refused: both keep their tasks in the same project', async (from, to) => {
		await expect(migrate(from, to)).rejects.toThrow('keep their tasks in the same project "beta"');
	});

	it('files left on the peer are a loss that needs --allow-loss', async () => {
		await createTask(sandbox.open('beta'), { title: 'With a file', attachments: [file] });

		const blocked = await migrate('alpha', 'other');
		const accepted = await migrate('alpha', 'other', ['attachments']);

		expect(blocked.losses).toContainEqual(
			expect.objectContaining({ kind: 'attachments', allowed: false, count: 1 })
		);
		expect(blocked.blocking).toContain('attachments');
		expect(accepted.blocking).not.toContain('attachments');
	});

	it('the plan reads what the peer can do, not the most a peer could', async () => {
		await sandbox.project('narrow', SAME + 'storage: { type: fake }\n');
		await sandbox.project('viaNarrow', SAME + remoteTo('narrow'));
		const registry = createBuiltinRegistry();
		const local = registry.lookup('local', 'storage');
		const capabilities = { ...local.capabilities, meta: false };
		registry.register(
			'plugins.fake.default',
			{
				...local,
				capabilities,
				create: async (options: Record<string, unknown>, context: StorageContext) => {
					const instance = await local.create(options, context);
					const backend = new Proxy(instance.backend, {
						get: (target, property) =>
							property === 'capabilities' ? capabilities : (Reflect.get(target, property) as unknown),
					}) as TaskBackend;
					return { ...instance, backend };
				},
			},
			['fake']
		);
		await createTask(sandbox.open('narrow', { registry }), { title: 'Already there' });
		await createTask(sandbox.open('other'), { title: 'To copy' });

		const result = await migrateProjects({
			from: resolveProjectReference('other', sandbox.env),
			to: resolveProjectReference('viaNarrow', sandbox.env),
			options: { ...DEFAULT_MIGRATION_OPTIONS, dryRun: true },
			resumeCommand: 'task migrate --resume',
			globalConfigDir: path.join(sandbox.env['XDG_CONFIG_HOME']!, 'global'),
			env: sandbox.env,
			registry,
		});

		// The marker scan is for a target with metadata only.
		expect(result.notes.join('\n')).not.toContain('looking for the marker');
		expect(result.losses.map(loss => loss.kind)).toContain('marker');
	});

	it('migrating refuses a remote side, with the fix', () => {
		const resolve = () =>
			resolveStorage(
				{
					type: 'migrating',
					fidelity: 'strict',
					options: {
						current: { type: 'local' },
						new: { type: 'remote', options: { peer: 'beta', transport: { type: 'local' } } },
					},
					fills: {},
				},
				'/c.yml',
				createBuiltinRegistry()
			);

		expect(resolve).toThrow('storage.options.new');
		expect(resolve).toThrow('task migrate');
	});
});

describe('remote: the envelope', () => {
	const opened: PeerOpenOptions[] = [];
	const open = (options: PeerOpenOptions) => {
		opened.push(options);
		return Promise.resolve({
			backend: { list: () => Promise.resolve([]) } as unknown as TaskBackend,
			opened: () => Promise.resolve({ capabilities: {} } as TaskBackend),
			settings: () => ({ statuses: [], types: [], priorities: [] }),
			takeNotices: () => [],
			dispose: () => Promise.resolve(),
		} satisfies PeerHandle);
	};
	const body = { schema: 1, route: ['alpha'], input: {}, delivery: 'command' };

	beforeEach(() => {
		opened.length = 0;
	});

	it.each(['command', 'application'])('hands the %s marker to the peer opener', async delivery => {
		await receiveCall('beta', 'list', { ...body, delivery }, open);

		expect(opened).toEqual([{ route: ['alpha'], delivery }]);
	});

	it.each([
		['the body', null],
		['the body', 'x'],
		['route', { ...body, route: undefined }],
		['route', { ...body, route: 'alpha' }],
		['route', { ...body, route: [] }],
		['route', { ...body, route: [1] }],
		['input', { ...body, input: null }],
		['schema', { ...body, schema: '1' }],
		['delivery', { ...body, delivery: 'order' }],
		['stamp', { ...body, stamp: 'x' }],
	])('refuses a malformed %s without opening anything', async (field, value) => {
		const answer = await receiveCall('beta', 'list', value, open);

		expect(answer).toMatchObject({ outcome: 'refused', error: expect.any(RemoteEnvelopeError) });
		const error = (answer as { error: RemoteEnvelopeError }).error;
		expect(error.message).toContain(field);
		expect(describeError(error)).toMatchObject({ kind: 'invalid', hint: expect.stringContaining('update') });
		expect(opened).toEqual([]);
	});

	it('a remote call is a command', async () => {
		await sandbox.project('beta');
		await sandbox.project('alpha', remoteTo('beta'));
		const resolved = resolveProjectReference('alpha', sandbox.env);
		const seen: PeerOpenOptions[] = [];
		const instance = await instanceFor('alpha', [], options => {
			seen.push(options);
			return open(options);
		});

		await instance.backend.list();
		await instance.dispose();

		expect(resolved.name).toBe('alpha');
		expect(seen[0]!.delivery).toBe('command');
	});
});

/** The instance of a remote storage of `name` over a peer opener of the test, collecting its log lines. */
async function instanceFor(
	name: string,
	lines: string[],
	openPeer: (options: PeerOpenOptions) => Promise<PeerHandle>,
	env: NodeJS.ProcessEnv = {}
) {
	const resolved = resolveStorage(
		{ type: 'remote', fidelity: 'strict', options: { peer: 'beta', transport: { type: 'local' } }, fills: {} },
		'/c.yml',
		createBuiltinRegistry()
	);
	return createStorageInstance(resolved, {
		source: '/c.yml',
		statuses: [],
		types: [],
		project: { name },
		tasksDir: '/unused',
		dataDir: '/unused',
		writeFile: () => {},
		env,
		fidelity: 'strict',
		fills: {},
		log: (level, message) => lines.push(`${level} ${message.replace(/ \(\d+ ms\)$/, '')}`),
		openPeer: (_peer, options) => openPeer(options),
	});
}

describe('remote: logs and failures', () => {
	const handle = (backend: Partial<TaskBackend>): PeerHandle => {
		const full = { capabilities: { labels: true }, ...backend } as unknown as TaskBackend;
		return {
			backend: full,
			opened: () => Promise.resolve(full),
			settings: () => ({ statuses: [], types: [], priorities: [] }),
			takeNotices: () => [],
			dispose: () => Promise.resolve(),
		};
	};
	const backend: Partial<TaskBackend> = {
		list: () => Promise.resolve([]),
		addLabel: () => Promise.resolve({ id: 'a' } as never),
		removeLabel: () => Promise.reject(new Error('disk full')),
		listLabels: () => Promise.reject(new Error('disk on fire')),
	};

	it('writes and refusals are always logged, reads only with TASK_DEBUG', async () => {
		const lines: string[] = [];
		const instance = await instanceFor('alpha', lines, () => Promise.resolve(handle(backend)));

		await instance.backend.list();
		await instance.backend.addLabel('a', 'x');
		await instance.dispose();

		expect(lines).toEqual(['info remote: addLabel -> beta hop 1: applied']);

		const debug: string[] = [];
		const verbose = await instanceFor('alpha', debug, () => Promise.resolve(handle(backend)), { TASK_DEBUG: '1' });
		await verbose.backend.list();
		await verbose.dispose();
		expect(debug).toContain('info remote: list -> beta hop 1: applied');
	});

	it('the hint of an unclassified failure depends on whether the operation writes', async () => {
		const instance = await instanceFor('alpha', [], () => Promise.resolve(handle(backend)));

		const read = await instance.backend.listLabels().catch((error: unknown) => describeError(error));
		const write = await instance.backend.removeLabel('a', 'x').catch((error: unknown) => describeError(error));
		await instance.dispose();

		expect(read).toMatchObject({ hint: expect.stringContaining('Nothing was written') });
		expect((read as { hint: string }).hint).not.toContain('may have been written');
		expect(write).toMatchObject({ hint: expect.stringContaining('may have been written') });
	});
});

describe('remote: task attach', () => {
	it('says to run it on the peer', async () => {
		await sandbox.project('beta');
		await sandbox.project('alpha', remoteTo('beta'));

		const error = await attachFiles(sandbox.open('alpha'), { id: 'x', attachments: [file] }).catch(
			(caught: unknown) => caught
		);

		expect(describeError(error).hint).toContain('-p beta');
	});
});
