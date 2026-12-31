// The replay contract: a storage that declares `imposedStamps` runs every write operation of the catalogue, cut after each disk write,
// then replays it, and must end exactly as an uncut run. Test helper (imports vitest), like backendContract.ts.
import { describe, expect, it } from 'vitest';

import { UnsupportedByBackendError } from '../backend/backendErrors.js';
import type { TaskBackend } from '../backend/TaskBackend.js';
import { OPERATION_CATALOGUE } from '../operations/catalogue.js';
import type { OperationName } from '../operations/catalogue.js';
import { derivedCommentId } from '../operations/operationStamp.js';
import type { OperationStamp } from '../operations/operationStamp.js';

export interface ReplayFixture {
	/** A new backend over the SAME data (a new process), calling `onDiskWrite` after every disk write. */
	open: (onDiskWrite: () => void) => TaskBackend;
	/** Everything stored, comparable with `toEqual`. */
	snapshot: () => Record<string, unknown>;
	dispose: () => void;
}

export interface ReplayCase {
	/** The capability the operation needs: a storage that declares it away has to refuse it, writing nothing. */
	needs?: 'commentAttachments' | 'taskAttachments';
	/** Builds the tasks the operation works on, with stamped writes so two runs are identical. */
	setup: (backend: TaskBackend) => Promise<string[]>;
	/** The operation under test, stamped with {@link OPERATION}. */
	run: (backend: TaskBackend, ids: string[]) => Promise<unknown>;
}

export const OPERATION: OperationStamp = { id: 'operation-under-test', at: '2027-02-01T10:00:00.000Z', author: 'ada' };
const stamp = OPERATION;
const at = stamp.at;
const image = (name: string) => ({ name, mimeType: 'image/png', bytes: new Uint8Array([1, 2, 3]) });

const setupStamp = (n: number): OperationStamp => ({ id: `setup-operation-${n}`, at: `2027-01-01T10:00:0${n}.000Z` });

/** `count` tasks, then `arrange` with their ids. */
function tasks(
	count: number,
	arrange?: (backend: TaskBackend, ids: string[]) => Promise<unknown>
): ReplayCase['setup'] {
	return async backend => {
		const ids: string[] = [];
		for (let n = 0; n < count; n++) {
			const record = await backend.create({ title: `task ${n}`, status: 'backlog' }, { stamp: setupStamp(n) });
			ids.push(record.id);
		}
		await arrange?.(backend, ids);
		return ids;
	};
}

const arranged = { stamp: setupStamp(8) };
// The comment an `arranged` addComment makes: its id derives from the stamp, the same in every run.
const SETUP_COMMENT = derivedCommentId(arranged.stamp.id);
const one = (
	run: (b: TaskBackend, id: string) => Promise<unknown>,
	arrange?: Parameters<typeof tasks>[1]
): ReplayCase => ({
	setup: tasks(1, arrange),
	run: (backend, ids) => run(backend, ids[0]!),
});

/**
 * One case (at least) per write operation of the catalogue. An operation missing here fails the suite; `null`: the operation is not
 * offered by a storage that replays (the backend must not implement it).
 */
export const REPLAY_CASES: Partial<Record<OperationName, ReplayCase[] | null>> = {
	create: [
		one(b => b.create({ title: 'plain', status: 'backlog' }, { stamp })),
		{
			needs: 'taskAttachments',
			setup: tasks(1),
			run: (b, [parentId]) =>
				b.create(
					{
						title: 'full',
						description: 'body',
						status: 'backlog',
						parentId: parentId!,
						priority: 'high',
						requester: 'flow',
						notBefore: at,
						attachments: [image('a.png'), image('b.png')],
					},
					{ stamp }
				),
		},
	],
	updateStatus: [one((b, id) => b.updateStatus(id, 'done', { stamp }))],
	setText: [one((b, id) => b.setText(id, { title: 'new title', description: 'new body' }, { stamp }))],
	setType: [one((b, id) => b.setType(id, 'bug', { stamp }))],
	clearType: [
		one(
			(b, id) => b.clearType(id, { stamp }),
			(b, [id]) => b.setType(id!, 'bug', arranged)
		),
	],
	addLabel: [one((b, id) => b.addLabel(id, 'ui', { stamp }))],
	removeLabel: [
		one(
			(b, id) => b.removeLabel(id, 'ui', { stamp }),
			(b, [id]) => b.addLabel(id!, 'ui', arranged)
		),
	],
	setMeta: [one((b, id) => b.setMeta(id, 'k', 'v', { stamp }))],
	removeMeta: [
		one(
			(b, id) => b.removeMeta(id, 'k', { stamp }),
			(b, [id]) => b.setMeta(id!, 'k', 'v', arranged)
		),
	],
	setParent: [
		{
			// Moves a child from one parent to another: the task, the index and both parents.
			setup: tasks(3, (b, [child, old]) => b.setParent(child!, old!, arranged)),
			run: (b, [child, , next]) => b.setParent(child!, next!, { stamp }),
		},
	],
	removeParent: [
		{
			setup: tasks(2, (b, [child, parent]) => b.setParent(child!, parent!, arranged)),
			run: (b, [child]) => b.removeParent(child!, { stamp }),
		},
	],
	addLink: [{ setup: tasks(2), run: (b, [from, to]) => b.addLink(from!, 'blockedBy', to!, { stamp }) }],
	removeLink: [
		{
			setup: tasks(2, (b, [from, to]) => b.addLink(from!, 'blockedBy', to!, arranged)),
			run: (b, [from, to]) => b.removeLink(from!, 'blockedBy', to!, { stamp }),
		},
	],
	addComment: [
		one((b, id) => b.addComment(id, 'hello', { stamp })),
		{
			needs: 'commentAttachments',
			...one((b, id) => b.addComment(id, 'with files', { stamp, attachments: [image('a.png'), image('b.png')] })),
		},
	],
	editComment: [
		one(
			(b, id) => b.editComment(id, SETUP_COMMENT, 'edited', { stamp }),
			(b, [id]) => b.addComment(id!, 'first', arranged)
		),
	],
	removeComment: [
		one(
			(b, id) => b.removeComment(id, SETUP_COMMENT, { stamp }),
			(b, [id]) => b.addComment(id!, 'first', arranged)
		),
	],
	setPriority: [one((b, id) => b.setPriority!(id, 'high', { stamp }))],
	clearPriority: [
		one(
			(b, id) => b.clearPriority!(id, { stamp }),
			(b, [id]) => b.setPriority!(id!, 'high', arranged)
		),
	],
	setAssignee: [one((b, id) => b.setAssignee!(id, 'worker', { stamp, expected: null }))],
	clearAssignee: [
		one(
			(b, id) => b.clearAssignee!(id, { stamp }),
			(b, [id]) => b.setAssignee!(id!, 'worker', arranged)
		),
	],
	claim: [
		one((b, id) => b.claim!(id, { claimedBy: 'worker', now: at, leaseUntil: '2027-02-01T11:00:00.000Z', stamp })),
		// A live lease taken over because the message says its holder is gone.
		one(
			(b, id) =>
				b.claim!(id, {
					claimedBy: 'worker',
					now: at,
					leaseUntil: '2027-02-01T11:00:00.000Z',
					holder: { host: 'replay-host', pid: 2 },
					goneHolder: { pid: 1 },
					stamp,
				}),
			(b, [id]) =>
				b.claim!(id!, {
					claimedBy: 'gone',
					now: at,
					leaseUntil: '2027-02-01T12:00:00.000Z',
					holder: { host: 'replay-host', pid: 1 },
					...arranged,
				})
		),
	],
	release: [
		one(
			(b, id) => b.release!(id, { claimedBy: 'worker', stamp }),
			(b, [id]) =>
				b.claim!(id!, { claimedBy: 'worker', now: at, leaseUntil: '2027-02-01T11:00:00.000Z', ...arranged })
		),
	],
	addAttachments: [
		{
			needs: 'taskAttachments',
			...one((b, id) => b.addAttachments!(id, [image('a.png'), image('b.png')], { stamp })),
		},
	],
	deleteTasks: [
		{
			// A set with everything a deletion touches: files, a child to orphan, a task linking to a deleted one.
			setup: tasks(4, async (b, [first, second, child, holder]) => {
				if (b.capabilities.taskAttachments === true) {
					await b.addAttachments!(first!, [image('a.png')], arranged);
				}
				await b.setParent(child!, first!, arranged);
				await b.addLink(holder!, 'blockedBy', first!, arranged);
				await b.addLink(holder!, 'causedBy', second!, arranged);
			}),
			run: (b, [first, second]) => b.deleteTasks([first!, second!], { stamp }),
		},
		{
			// A parent and its child, linked to each other, in one set.
			setup: tasks(2, async (b, [parent, child]) => {
				await b.setParent(child!, parent!, arranged);
				await b.addLink(child!, 'blockedBy', parent!, arranged);
			}),
			run: (b, [parent, child]) => b.deleteTasks([parent!, child!], { stamp }),
		},
	],
	syncLabels: null,
	syncConfig: null,
};

class Cut extends Error {}

const writeOperations = (Object.keys(OPERATION_CATALOGUE) as OperationName[]).filter(
	name => OPERATION_CATALOGUE[name].effect === 'write'
);

/** Throws when a write operation of the catalogue has no replay case. */
export function assertReplayCasesComplete(cases: Partial<Record<OperationName, unknown>>): void {
	const missing = writeOperations.filter(name => cases[name] === undefined);
	if (missing.length > 0) {
		throw new Error(`Write operations without a replay test: ${missing.join(', ')}. Add them to REPLAY_CASES.`);
	}
}

/** True when the storage declares away what the case needs; it then has to refuse the operation and write nothing. */
async function refused(factory: () => ReplayFixture, replayCase: ReplayCase): Promise<boolean> {
	const fixture = factory();
	try {
		const ids = await replayCase.setup(fixture.open(() => {}));
		const backend = fixture.open(() => {});
		if (backend.capabilities[replayCase.needs!] === true) return false;
		const before = fixture.snapshot();
		await expect(replayCase.run(backend, ids)).rejects.toThrow(`(capability "${replayCase.needs!}")`);
		expect(fixture.snapshot()).toEqual(before);
		return true;
	} finally {
		fixture.dispose();
	}
}

async function runUncut(factory: () => ReplayFixture, replayCase: ReplayCase) {
	const fixture = factory();
	try {
		const ids = await replayCase.setup(fixture.open(() => {}));
		let writes = 0;
		await replayCase.run(
			fixture.open(() => writes++),
			ids
		);
		return { state: fixture.snapshot(), writes };
	} finally {
		fixture.dispose();
	}
}

/** The run is cut right after its `after`-th disk write, then replayed by a new backend. */
async function runCut(factory: () => ReplayFixture, replayCase: ReplayCase, after: number) {
	const fixture = factory();
	try {
		const ids = await replayCase.setup(fixture.open(() => {}));
		let writes = 0;
		const cut = fixture.open(() => {
			if (++writes === after) throw new Cut(`cut after disk write ${after}`);
		});
		await expect(replayCase.run(cut, ids), `the run must stop at disk write ${after}`).rejects.toThrow('cut after');
		await replayCase.run(
			fixture.open(() => {}),
			ids
		);
		return fixture.snapshot();
	} finally {
		fixture.dispose();
	}
}

export function runReplayContract(name: string, factory: () => ReplayFixture): void {
	describe(`replay contract: ${name}`, () => {
		it('has a replay case for every write operation of the catalogue', () => {
			assertReplayCasesComplete(REPLAY_CASES);
		});

		for (const operation of writeOperations) {
			const cases = REPLAY_CASES[operation];
			if (cases === null) {
				it(`${operation}: not offered by this storage`, async () => {
					const fixture = factory();
					try {
						const backend = fixture.open(() => {}) as unknown as Record<
							string,
							(input: object) => Promise<unknown>
						>;
						// Absent, or there and refusing (a wrapper offers every method of the port).
						if (backend[operation] !== undefined) {
							await expect(backend[operation]!({}), `add a replay case for ${operation}`).rejects.toThrow(
								UnsupportedByBackendError
							);
						}
					} finally {
						fixture.dispose();
					}
				});
				continue;
			}
			(cases ?? []).forEach((replayCase, index) => {
				it(`${operation} #${index + 1}: cut after any disk write then replayed ends like an uncut run`, async () => {
					if (replayCase.needs !== undefined && (await refused(factory, replayCase))) return;
					const uncut = await runUncut(factory, replayCase);
					expect(uncut.writes).toBeGreaterThan(0);
					for (let after = 1; after <= uncut.writes; after++) {
						expect(await runCut(factory, replayCase, after), `cut after disk write ${after}`).toEqual(
							uncut.state
						);
					}
				});
			});
		}
	});
}
