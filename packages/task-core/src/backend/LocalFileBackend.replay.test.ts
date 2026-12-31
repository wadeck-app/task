import { describe, expect, it } from 'vitest';

import { assertReplayCasesComplete, OPERATION, REPLAY_CASES } from '../contract/replayContract';
import { InvalidOperationStampError } from '../operations/operationStamp';
import type { LocalFileBackend } from './LocalFileBackend';
import { localReplayFixture } from './localReplay.testkit';

describe('imposed stamp', () => {
	it('names the write operation that has no replay case', () => {
		const { addLink: _dropped, ...rest } = REPLAY_CASES;
		expect(() => assertReplayCasesComplete(rest)).toThrow(/addLink/);
	});

	async function withBackend(check: (backend: LocalFileBackend, state: () => object) => Promise<void>) {
		const fixture = localReplayFixture();
		try {
			await check(fixture.open(() => {}) as LocalFileBackend, fixture.snapshot);
		} finally {
			fixture.dispose();
		}
	}

	it('gives the ids and times of the stamp, and no author the caller did not give', () =>
		withBackend(async backend => {
			const stamp = OPERATION;
			const task = await backend.create({ title: 't', status: 'backlog' }, { stamp });
			expect(task.id).toMatch(/^[0-9a-z]{8}$/);
			expect([task.createdAt, task.updatedAt]).toEqual([stamp.at, stamp.at]);
			const { comment } = await backend.addComment(task.id, 'hi', { stamp });
			expect(comment).toMatchObject({ at: stamp.at });
			expect(comment.author).toBeUndefined();
			expect(comment.id).toMatch(/^[0-9a-z]{6}$/);
		}));

	it.each(['../../escape', 'a/b', 'a\\b', '..', 'short', 'x'.repeat(65)])(
		'refuses the operation id %j before writing',
		id =>
			withBackend(async (backend, state) => {
				const before = state();
				const create = backend.create({ title: 't', status: 'backlog' }, { stamp: { ...OPERATION, id } });
				await expect(create).rejects.toThrow(InvalidOperationStampError);
				expect(state()).toEqual(before);
			})
	);

	it.each(['..', '../x', 'a/b', 'a\\b', ''])('refuses the target id %j before writing anything', target =>
		withBackend(async (backend, state) => {
			const stamp = OPERATION;
			const task = await backend.create(
				{ title: 't', status: 'backlog' },
				{ stamp: { ...stamp, id: 'setup-operation' } }
			);
			const before = state();
			const refused = [
				backend.deleteTasks([task.id, target], { stamp }),
				backend.setParent(task.id, target, { stamp }),
				backend.addLink(task.id, 'blockedBy', target, { stamp }),
				backend.removeComment(task.id, target, { stamp }),
				backend.create({ title: 'c', status: 'backlog', parentId: target }, { stamp }),
			];
			for (const call of refused) await expect(call).rejects.toThrow(InvalidOperationStampError);
			expect(state()).toEqual(before);
		})
	);

	it.each([
		['a priority the project does not have', { priority: 'x'.repeat(51) }],
		[
			'an attachment name that is a path',
			{ attachments: [{ name: '../a.png', mimeType: 'image/png', bytes: new Uint8Array(1) }] },
		],
	])('a create with %s writes nothing', (_what, extra) =>
		withBackend(async (backend, state) => {
			const before = state();
			const create = backend.create({ title: 't', status: 'backlog', ...extra }, { stamp: OPERATION });
			await expect(create).rejects.toThrow();
			expect(state()).toEqual(before);
		})
	);

	it('accepts a revision the operation itself already changed, and refuses another stale one', () =>
		withBackend(async backend => {
			const task = await backend.create(
				{ title: 't', status: 'backlog' },
				{ stamp: { ...OPERATION, id: 'setup-operation', at: '2027-01-01T00:00:00.000Z' } }
			);
			const options = { stamp: OPERATION, expectedRevision: task.revision };
			await backend.updateStatus(task.id, 'done', options);
			await expect(backend.updateStatus(task.id, 'done', options)).resolves.toMatchObject({ status: 'done' });
			const other = { stamp: { ...OPERATION, at: '2027-03-01T00:00:00.000Z' }, expectedRevision: task.revision };
			await expect(backend.addLabel(task.id, 'l', other)).rejects.toThrow(/changed/);
		}));
});
