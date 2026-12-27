import { describe, expect, it } from 'vitest';
import type { BoardCardData } from './boardModel.js';
import { groupCounts, groupLabel, opensGroup } from './groupModel.js';

const card = (id: string, group?: string): BoardCardData => ({
	id,
	taskKey: id,
	headline: id,
	...(group ? { group } : {}),
});

describe('groupModel', () => {
	it('counts cards per group and ignores ungrouped ones', () => {
		const counts = groupCounts([card('1', 'a'), card('2', 'a'), card('3'), card('4', 'b')]);
		expect([...counts]).toEqual([
			['a', 2],
			['b', 1],
		]);
	});

	it('opens a group on the first card and on every change, never on an ungrouped card', () => {
		const cards = [card('1', 'a'), card('2', 'a'), card('3', 'b'), card('4'), card('5', 'b')];
		expect(cards.map((_, i) => opensGroup(cards, i))).toEqual([true, false, true, false, true]);
	});

	it('labels a group for a screen reader', () => {
		expect(groupLabel('x', 1)).toBe('x, 1 card');
		expect(groupLabel('x', 2)).toBe('x, 2 cards');
	});
});
