import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groupedColumns, groupedLayout, sortedColumns, sortedLayout } from '../../kanban/boardFixtures.js';
import { normalizeColumns, SORT_OPTIONS } from '../../kanban/boardModel.js';
import { deferred, FakeEventSource, jsonResponse, stubFetch } from '../../testHelpers.js';
import { KanbanBoard } from './KanbanBoard.js';

// Sort inside a column (set in the board settings), the separators between groups of cards, and no sort control on the board.

function sortedAnswer(extra: Record<string, unknown> = {}) {
	return {
		columns: sortedColumns(),
		config: { isDefault: false, columns: sortedLayout().columns },
		allStatuses: sortedLayout().allStatuses,
		version: 's1',
		hasCards: true,
		emptyText: null,
		warning: null,
		...extra,
	};
}

let calls: ReturnType<typeof stubFetch>['calls'];

beforeEach(() => {
	FakeEventSource.reset();
	vi.stubGlobal('EventSource', FakeEventSource);
	window.localStorage.clear();
	calls = stubFetch(() => jsonResponse(sortedAnswer())).calls;
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function setup(extra: Partial<React.ComponentProps<typeof KanbanBoard>> = {}) {
	return render(
		<KanbanBoard
			columns={sortedColumns()}
			config={{ isDefault: false, columns: sortedLayout().columns }}
			allStatuses={sortedLayout().allStatuses}
			version="s1"
			projectParam="p1"
			apiBase="/api/modules/task"
			{...extra}
		/>
	);
}

const column = (key: string): HTMLElement => screen.getByTestId(`kanban-column-${key}`);
const separators = (key: string): HTMLElement[] => within(column(key)).queryAllByRole('separator');
describe('board model', () => {
	it('keeps the sort of a column and the group of a card', () => {
		const [, doing] = normalizeColumns(sortedColumns());
		expect(doing!.sort).toBe('assignee');
		expect(doing!.cards.map(card => card.group)).toEqual(['ann', 'ann', 'bob']);
	});

	it('drops an unknown sort value without failing', () => {
		const raw = groupedColumns().map(entry => ({ ...entry, sort: 'random' }));
		const columns = normalizeColumns(raw);
		expect(columns.every(entry => entry.sort === undefined)).toBe(true);
	});

	it('offers the default order and the eight sorts, saying which ones form groups', () => {
		expect(SORT_OPTIONS.map(option => option.label)).toEqual([
			'Default order',
			'Status',
			'Priority',
			'Assignee',
			'By type',
			'Oldest first',
			'Newest first',
			'Longest in column',
			'Shortest in column',
		]);
		expect(SORT_OPTIONS.filter(option => option.groups).map(option => option.value)).toEqual([
			'status',
			'priority',
			'assignee',
			'type',
		]);
	});

	it('accepts the new sorts of a stored layout and still drops an unknown one', () => {
		for (const sort of ['type', 'longest', 'shortest']) {
			const columns = normalizeColumns(groupedColumns().map(entry => ({ ...entry, sort })));
			expect(columns.every(entry => entry.sort === sort)).toBe(true);
		}
	});
});

describe('separators between groups', () => {
	it('none when no card carries a group', () => {
		setup({ columns: groupedColumns(), config: { isDefault: false, columns: groupedLayout().columns } });
		expect(screen.queryAllByRole('separator')).toHaveLength(0);
	});

	it('one before the first card of every group, the first one included, named by the group', () => {
		setup();
		const doing = separators('Doing');
		expect(doing.map(entry => entry.getAttribute('aria-label'))).toEqual(['ann, 2 cards', 'bob, 1 card']);
		const order = Array.from(
			column('Doing').querySelectorAll('[role="separator"], [data-testid="kanban-card"]')
		).map(element => element.getAttribute('data-card-id') ?? element.getAttribute('aria-label'));
		expect(order).toEqual(['ann, 2 cards', 'ccc33333', 'eee55555', 'bob, 1 card', 'fff66666']);
		// a sort that forms no group (newest) and no sort: no separator
		expect(separators('Closed')).toHaveLength(0);
		expect(separators('To do')).toHaveLength(0);
	});
});

describe('no sort control on the board (the sort is set in the board settings)', () => {
	it('has no sort button in a column header, no sort select and no A/B variant mark', () => {
		setup();
		expect(screen.queryByRole('button', { name: /^Sort column/ })).toBeNull();
		expect(screen.queryByRole('combobox', { name: /sort/i })).toBeNull();
		expect(screen.getByTestId('kanban-board')).not.toHaveAttribute('data-sort-variant');
	});

});
