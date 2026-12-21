import { describe, expect, it } from 'vitest';
import { draftFromLayout, draftToConfigBody, hiddenStatuses, insertPointChanged } from './columnsDraft.js';

describe('columnsDraft', () => {
	it('builds the draft from the layout, one id per position, copying the statuses', () => {
		const statuses = ['open', 'wip'];
		const draft = draftFromLayout([{ name: 'A', statuses, sort: 'priority' }, { name: 'B', statuses: [] }]);
		expect(draft).toEqual([
			{ id: 0, name: 'A', statuses: ['open', 'wip'], sort: 'priority' },
			{ id: 1, name: 'B', statuses: [] },
		]);
		expect(draft[0]!.statuses).not.toBe(statuses);
	});

	it('leaves sort and finishedFor out of the body when they are the default', () => {
		const body = draftToConfigBody([{ id: 3, name: 'A', statuses: ['open'] }], 'none');
		expect(body).toEqual({ columns: [{ name: 'A', statuses: ['open'] }] });
		expect(draftToConfigBody([{ id: 3, name: 'A', statuses: ['open'], sort: 'newest' }], '1d')).toEqual({
			columns: [{ name: 'A', statuses: ['open'], sort: 'newest' }],
			finishedFor: '1d',
		});
	});

	it('lists the statuses in no column in the project order', () => {
		const all = [{ name: 'a' }, { name: 'b' }, { name: 'c' }];
		expect(hiddenStatuses([{ id: 0, name: 'X', statuses: ['b'] }], all)).toEqual(['a', 'c']);
	});

	it('tells a changed insert point', () => {
		const point = { column: 1, index: 0, anchor: 'a', side: 'before' as const };
		expect(insertPointChanged(null, point)).toBe(true);
		expect(insertPointChanged({ ...point, index: 5 }, point)).toBe(false);
		expect(insertPointChanged({ ...point, side: 'after' }, point)).toBe(true);
	});
});
