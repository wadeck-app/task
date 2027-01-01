// The pure model of the groups of a kanban column: tone, screen reader label, counts and where a group opens. No markup.
import { hashIndex, TONES, toneOf } from '../shared/tones.js';
import type { Tone } from '../shared/tones.js';
import type { BoardCardData, BoardColumnData } from './boardModel.js';

/** The tone of a group: the tone of its status for a column sorted by status, else a stable tone picked from its name. */
export function groupTone(column: BoardColumnData, group: string): Tone {
	if (column.sort === 'status') {
		const status = column.statuses.find(entry => entry.name === group);
		if (status !== undefined) {
			return toneOf(status.tone);
		}
	}
	return TONES[hashIndex(group, TONES.length)]!;
}

/** What a screen reader hears for a group: its name and the number of its cards in the column. */
export function groupLabel(group: string, count: number): string {
	return `${group}, ${count} ${count === 1 ? 'card' : 'cards'}`;
}

/** The number of cards of each group (cards without a group are not counted). */
export function groupCounts(cards: BoardCardData[]): Map<string, number> {
	const counts = new Map<string, number>();
	for (const card of cards) {
		if (card.group !== undefined) {
			counts.set(card.group, (counts.get(card.group) ?? 0) + 1);
		}
	}
	return counts;
}

/** True when the card at `index` opens a group: it has one and it is the first card or differs from the previous card's group. */
export function opensGroup(cards: BoardCardData[], index: number): boolean {
	const group = cards[index]?.group;
	return group !== undefined && (index === 0 || group !== cards[index - 1]?.group);
}
