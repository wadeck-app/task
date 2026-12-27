import type { TaskSummary } from '@wadeck-app/task-core';
import type { Keyed } from '@wadeck-app/task-service';
import { describe, expect, it } from 'vitest';

import { orderColumn } from './boardView.js';
import type { OpenedProject } from '../projects/projects.js';

// The order of a column on its own (no project, no backend): what the route tests cannot build, a task WITHOUT `statusSince` (an index
// or a forge that cannot tell) and a type the config no longer lists.

const ctx = {
	config: { priorities: ['high', 'normal', 'low'], defaults: { priority: 'normal' }, types: ['bug', 'feature'] },
} as unknown as OpenedProject;
const infos = [{ name: 'doing', default: false, terminal: false }];

const task = (id: string, extra: Partial<TaskSummary> = {}): Keyed<TaskSummary> => ({
	id,
	taskKey: id,
	title: id,
	status: 'doing',
	createdAt: '2026-11-01T00:00:00.000Z',
	...extra,
});

const ids = (cards: Array<{ task: Keyed<TaskSummary> }>): string[] => cards.map(card => card.task.id);

describe('longest / shortest: a task with no statusSince goes last, whichever way', () => {
	const tasks = [
		task('none-b'),
		task('late', { statusSince: '2026-11-05T00:00:00.000Z' }),
		task('none-a'),
		task('early', { statusSince: '2026-11-02T00:00:00.000Z' }),
	];

	it('longest: earliest entry first, then the undated ones in id order', () => {
		expect(ids(orderColumn(ctx, infos, tasks, 'longest'))).toEqual(['early', 'late', 'none-a', 'none-b']);
	});

	it('shortest: latest entry first, the undated ones still last', () => {
		expect(ids(orderColumn(ctx, infos, tasks, 'shortest'))).toEqual(['late', 'early', 'none-a', 'none-b']);
	});
});

describe('type: unknown types after the config ones, A to Z, no type last', () => {
	it('orders config types by the config, then unknown ones A to Z ignoring case, then the untyped, with stable ties', () => {
		const tasks = [
			task('untyped'),
			task('zeta', { type: 'zeta' }),
			task('feat', { type: 'feature' }),
			task('alpha-upper', { type: 'Alpha' }),
			task('bug-2', { type: 'bug', createdAt: '2026-11-03T00:00:00.000Z' }),
			task('bug-1', { type: 'bug', createdAt: '2026-11-02T00:00:00.000Z' }),
			task('alpha-lower', { type: 'alpha', createdAt: '2026-11-04T00:00:00.000Z' }),
		];

		const cards = orderColumn(ctx, infos, tasks, 'type');

		// 'Alpha' and 'alpha' tie ignoring case: the usual order (priority, then age) decides, so Alpha (older) comes first
		expect(ids(cards)).toEqual(['bug-1', 'bug-2', 'feat', 'alpha-upper', 'alpha-lower', 'zeta', 'untyped']);
		expect(cards.at(-1)!.group).toBe('No type');
		// the same input in another order gives the same answer
		expect(ids(orderColumn(ctx, infos, [...tasks].reverse(), 'type'))).toEqual(ids(cards));
	});
});
