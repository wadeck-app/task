import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	groupedColumns,
	groupedLayout,
	sampleColumns,
	sortedColumns,
	sortedLayout,
} from '../../kanban/boardFixtures.js';
import { FakeEventSource, jsonResponse, stubFetch } from '../../testHelpers.js';
import { KanbanBoard } from './KanbanBoard.js';

// Columns that GROUP statuses (config.yml `board`), one drop area per status while a card is dragged, and the editor of the layout.

type OnAction = ReturnType<typeof vi.fn<(...args: any[]) => unknown>>;
let onAction: OnAction;

function grouped(extra: Record<string, unknown> = {}) {
	return {
		columns: groupedColumns(),
		config: { isDefault: false, columns: groupedLayout().columns },
		allStatuses: groupedLayout().allStatuses,
		version: 'g1',
		hasCards: true,
		emptyText: null,
		warning: null,
		...extra,
	};
}

beforeEach(() => {
	FakeEventSource.reset();
	vi.stubGlobal('EventSource', FakeEventSource);
	window.localStorage.clear();
	onAction = vi.fn<(...args: any[]) => unknown>().mockResolvedValue(undefined);
	stubFetch(() => jsonResponse(grouped()));
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function setup(extra: Partial<React.ComponentProps<typeof KanbanBoard>> = {}) {
	return render(
		<KanbanBoard
			columns={groupedColumns()}
			version="g1"
			projectParam="p1"
			moveAction="moveCard"
			apiBase="/api/modules/task"
			onAction={onAction}
			{...extra}
		/>
	);
}

const column = (key: string): HTMLElement => screen.getByTestId(`kanban-column-${key}`);
const card = (id: string): HTMLElement => document.querySelector(`[data-card-id="${id}"]`) as HTMLElement;

function dataTransfer(id: string) {
	return { setData: vi.fn(), getData: vi.fn(() => id), effectAllowed: '', dropEffect: '' };
}

describe('grouped columns', () => {
	it('the header shows the column name and the count of all its statuses', () => {
		setup();
		const header = within(column('Doing')).getByRole('banner');
		expect(header).toHaveTextContent('Doing');
		expect(within(header).getByTestId('kanban-count')).toHaveTextContent('2');
	});

	it('cards of a grouped column show their status; the card of a one-status column does not', () => {
		setup();
		const pills = within(column('Doing')).getAllByTestId('kanban-card-status');
		expect(pills.map(pill => pill.textContent)).toEqual(['doing', 'review']);
		expect(within(column('To do')).queryByTestId('kanban-card-status')).toBeNull();
		expect(within(column('Closed')).getByTestId('kanban-card-status')).toHaveTextContent('done');
	});

	it('a status in no column is not on the board: no column, no Unmapped, no drop area, no Move to entry', async () => {
		setup();
		expect(screen.getAllByRole('region').map(region => region.getAttribute('aria-label'))).toEqual([
			'To do',
			'Doing',
			'Closed',
		]);
		expect(screen.queryByText('Unmapped')).toBeNull();
		fireEvent.dragStart(card('aaa11111'), { dataTransfer: dataTransfer('aaa11111') });
		expect(screen.queryByTestId('kanban-drop-area-parked')).toBeNull();
		fireEvent.dragEnd(card('aaa11111'), { dataTransfer: dataTransfer('aaa11111') });
		await userEvent.setup().click(screen.getByRole('button', { name: 'Move aaa11111 to another status' }));
		expect(screen.getAllByRole('menuitem').map(item => item.textContent)).not.toContain('parked');
	});

	it('the hiddenNote of the answer is ONE muted status line under the toolbar', async () => {
		const note =
			'2 tasks are in a status with no column and are not shown: parked (2). Add the status to a column in Configure columns to show it.';
		stubFetch(() => jsonResponse(grouped({ hiddenNote: note })));
		setup({ columns: undefined });
		await screen.findByTestId('kanban-column-Doing');
		const line = screen.getByTestId('kanban-hidden-note');
		expect(line).toHaveTextContent(note);
		expect(line).toHaveAttribute('role', 'status');
		expect(line.className).toMatch(/\btext-xs\b/);
		expect(line.className).toMatch(/\btext-muted\b/);
		// under the toolbar, before the columns
		const order = Array.from(
			screen
				.getByTestId('kanban-board')
				.querySelectorAll(
					'[data-testid="kanban-configure"], [data-testid="kanban-hidden-note"], [data-testid="kanban-column-Doing"]'
				)
		).map(element => element.getAttribute('data-testid'));
		expect(order).toEqual(['kanban-configure', 'kanban-hidden-note', 'kanban-column-Doing']);
	});

	it('the page gives the first hiddenNote as a prop; none drawn when it is null', () => {
		const first = setup({ hiddenNote: '1 task is in a status with no column and is not shown: parked (1).' });
		expect(screen.getByTestId('kanban-hidden-note')).toHaveTextContent('parked (1)');
		first.unmount();
		setup({ hiddenNote: null });
		expect(screen.queryByTestId('kanban-hidden-note')).toBeNull();
	});
});

describe('drop areas: one band per status over the whole column body', () => {
	const bands = (key: string): HTMLElement[] =>
		Array.from(column(key).querySelectorAll<HTMLElement>('[data-testid^="kanban-drop-area-"]')).filter(
			element => element.getAttribute('data-testid') !== 'kanban-band-dot'
		);
	const names = (key: string): string[] => bands(key).map(area => area.getAttribute('data-status') ?? '');

	it('there is none until a card is dragged', () => {
		setup();
		expect(screen.queryByTestId('kanban-drop-areas')).toBeNull();
	});

	it('while a card is dragged every column shows N bands for its N statuses, in order, the current one marked', () => {
		setup();

		fireEvent.dragStart(card('ccc33333'), { dataTransfer: dataTransfer('ccc33333') });

		expect(names('To do')).toEqual(['todo']);
		expect(names('Doing')).toEqual(['doing', 'review']);
		expect(names('Closed')).toEqual(['done', 'rejected']);
		const current = screen.getByTestId('kanban-drop-area-doing');
		expect(current).toHaveAttribute('data-current', 'true');
		expect(current).toHaveTextContent('current');
		expect(screen.getByTestId('kanban-drop-area-review')).not.toHaveAttribute('data-current');
		expect(screen.getByTestId('kanban-drop-area-review')).toHaveAccessibleName('Drop here to set status review');

		fireEvent.dragEnd(card('ccc33333'), { dataTransfer: dataTransfer('ccc33333') });
		expect(screen.queryByTestId('kanban-drop-areas')).toBeNull();
	});

	it('each band is labelled with its status name and the tone dot of the status', () => {
		setup();
		fireEvent.dragStart(card('aaa11111'), { dataTransfer: dataTransfer('aaa11111') });

		const review = screen.getByTestId('kanban-drop-area-review');
		expect(review).toHaveTextContent('review');
		expect(within(review).getByTestId('kanban-band-dot').className).toMatch(/\bbg-/);
		expect(review).toHaveAttribute('data-tone', 'warning');
	});

	it('the bands cover the whole body of the column: an absolute overlay over the cards, the bands of equal height', () => {
		setup();
		fireEvent.dragStart(card('aaa11111'), { dataTransfer: dataTransfer('aaa11111') });

		const overlays = within(column('Doing')).getAllByTestId('kanban-drop-areas');
		expect(overlays).toHaveLength(1);
		const overlay = overlays[0]!;
		expect(overlay.className).toMatch(/\babsolute\b/);
		expect(overlay.className).toMatch(/\binset-0\b/);
		expect(overlay.className).toMatch(/\bflex-col\b/);
		// the overlay sits in the body of the column, which also holds the cards
		const body = within(column('Doing')).getByTestId('kanban-column-body');
		expect(overlay.parentElement).toBe(body);
		expect(body.className).toMatch(/\brelative\b/);
		expect(body.className).toMatch(/\bflex-1\b/);
		expect(bands('Doing')).toHaveLength(2);
		for (const band of bands('Doing')) {
			expect(band.className).toMatch(/\bflex-1\b/);
			expect(band.className).toMatch(/\bbasis-0\b/);
		}
	});

	it('a one-status column has ONE band over its whole body', () => {
		setup();
		fireEvent.dragStart(card('ccc33333'), { dataTransfer: dataTransfer('ccc33333') });

		const overlay = within(column('To do')).getByTestId('kanban-drop-areas');
		expect(overlay.children).toHaveLength(1);
		expect(overlay.children[0]).toHaveAttribute('data-status', 'todo');
	});

	it('the cards stay drawn, dimmed, behind the bands', () => {
		setup();
		fireEvent.dragStart(card('aaa11111'), { dataTransfer: dataTransfer('aaa11111') });

		const cards = within(column('Doing')).getByTestId('kanban-column-cards');
		expect(within(cards).getByText('Build it')).toBeInTheDocument();
		expect(cards.className).toMatch(/\bopacity-\d+\b/);
		fireEvent.dragEnd(card('aaa11111'), { dataTransfer: dataTransfer('aaa11111') });
		expect(within(column('Doing')).getByTestId('kanban-column-cards').className).not.toMatch(/\bopacity-\d+\b/);
	});

	it('while dragging, the columns stretch to the tallest one, so a short or empty column is as tall as the others', () => {
		setup();
		const row = column('Doing').parentElement!;
		expect(row.className).toMatch(/\bitems-start\b/);

		fireEvent.dragStart(card('aaa11111'), { dataTransfer: dataTransfer('aaa11111') });

		expect(row.className).toMatch(/\bitems-stretch\b/);
		expect(row.className).not.toMatch(/\bitems-start\b/);
		// a least height too, for a board whose columns are all short
		expect(within(column('To do')).getByTestId('kanban-column-body').className).toMatch(/\bmin-h-\[/);
	});

	it('an empty column is droppable on its band', () => {
		const columns = groupedColumns();
		columns[2]!.cards = [];
		columns[2]!.count = 0;
		setup({ columns });
		const transfer = dataTransfer('aaa11111');

		fireEvent.dragStart(card('aaa11111'), { dataTransfer: transfer });
		const band = within(column('Closed')).getByTestId('kanban-drop-area-done');
		fireEvent.dragOver(band, { dataTransfer: transfer });
		fireEvent.drop(band, { dataTransfer: transfer });

		expect(onAction).toHaveBeenCalledWith(
			'moveCard',
			{ projectParam: 'p1', cardId: 'aaa11111', status: 'done' },
			{ body: { status: 'done' } }
		);
	});

	it('hovering a band highlights it alone', () => {
		setup();
		const transfer = dataTransfer('aaa11111');
		fireEvent.dragStart(card('aaa11111'), { dataTransfer: transfer });
		const review = screen.getByTestId('kanban-drop-area-review');
		fireEvent.dragOver(review, { dataTransfer: transfer });

		expect(review).toHaveAttribute('data-drop-target', 'true');
		expect(review.className).toMatch(/\bring-2\b/);
		expect(screen.getByTestId('kanban-drop-area-doing')).not.toHaveAttribute('data-drop-target');
	});

	it('dropping on a band sets EXACTLY that status (a status of a grouped column, not the first one)', () => {
		setup();
		const transfer = dataTransfer('aaa11111');

		fireEvent.dragStart(card('aaa11111'), { dataTransfer: transfer });
		const area = screen.getByTestId('kanban-drop-area-review');
		fireEvent.dragOver(area, { dataTransfer: transfer });
		fireEvent.drop(area, { dataTransfer: transfer });

		expect(onAction).toHaveBeenCalledTimes(1);
		expect(onAction).toHaveBeenCalledWith(
			'moveCard',
			{ projectParam: 'p1', cardId: 'aaa11111', status: 'review' },
			{ body: { status: 'review' } }
		);
	});

	it('the second status of a closed group is a target too', () => {
		setup();
		const transfer = dataTransfer('aaa11111');
		fireEvent.dragStart(card('aaa11111'), { dataTransfer: transfer });
		fireEvent.drop(screen.getByTestId('kanban-drop-area-rejected'), { dataTransfer: transfer });
		expect(onAction).toHaveBeenLastCalledWith(
			'moveCard',
			{ projectParam: 'p1', cardId: 'aaa11111', status: 'rejected' },
			{ body: { status: 'rejected' } }
		);
	});

	it('the band of the current status is inert, and the column outside its bands takes no drop', () => {
		setup();
		const transfer = dataTransfer('ccc33333');
		fireEvent.dragStart(card('ccc33333'), { dataTransfer: transfer });

		fireEvent.dragOver(screen.getByTestId('kanban-drop-area-doing'), { dataTransfer: transfer });
		expect(screen.getByTestId('kanban-drop-area-doing')).not.toHaveAttribute('data-drop-target');
		fireEvent.drop(screen.getByTestId('kanban-drop-area-doing'), { dataTransfer: transfer });
		fireEvent.dragOver(column('To do'), { dataTransfer: transfer });
		fireEvent.drop(column('To do'), { dataTransfer: transfer });

		expect(onAction).not.toHaveBeenCalled();
	});

	it('a drop on the band of a one-status column moves once', () => {
		setup();
		const transfer = dataTransfer('ccc33333');
		fireEvent.dragStart(card('ccc33333'), { dataTransfer: transfer });
		fireEvent.drop(screen.getByTestId('kanban-drop-area-todo'), { dataTransfer: transfer });
		expect(onAction).toHaveBeenCalledTimes(1);
		expect(onAction).toHaveBeenLastCalledWith(
			'moveCard',
			{ projectParam: 'p1', cardId: 'ccc33333', status: 'todo' },
			{ body: { status: 'todo' } }
		);
	});

	it('the moved card is drawn at once in the column of its new status, with its new status', async () => {
		setup();
		const transfer = dataTransfer('aaa11111');
		fireEvent.dragStart(card('aaa11111'), { dataTransfer: transfer });
		fireEvent.drop(screen.getByTestId('kanban-drop-area-review'), { dataTransfer: transfer });
		fireEvent.dragEnd(card('aaa11111'), { dataTransfer: transfer });

		await waitFor(() => expect(within(column('Doing')).queryByText('Write the spec')).not.toBeNull());
		const pills = within(column('Doing')).getAllByTestId('kanban-card-status');
		expect(pills.map(pill => pill.textContent)).toContain('review');
	});

	it('readOnly: no drag, no band', () => {
		setup({ readOnly: true });
		expect(document.querySelector('[draggable="true"]')).toBeNull();
		fireEvent.dragStart(card('aaa11111'), { dataTransfer: dataTransfer('aaa11111') });
		expect(screen.queryByTestId('kanban-drop-areas')).toBeNull();
	});
});

describe('the order of the statuses of a column is the order of the config', () => {
	/** groupedColumns() whose "Doing" lists review BEFORE doing (the project order is doing, review). */
	function reversed(): ReturnType<typeof groupedColumns> {
		return groupedColumns().map(entry =>
			entry.key === 'Doing' ? { ...entry, statuses: [entry.statuses[1]!, entry.statuses[0]!] } : entry
		);
	}

	it('the bands follow column.statuses, not the project order', () => {
		setup({ columns: reversed() });
		fireEvent.dragStart(card('aaa11111'), { dataTransfer: dataTransfer('aaa11111') });
		const names = Array.from(column('Doing').querySelectorAll('[data-status]')).map(area =>
			area.getAttribute('data-status')
		);
		expect(names).toEqual(['review', 'doing']);
	});

	it('the Move to menu lists them in that order too', async () => {
		const user = userEvent.setup();
		setup({ columns: reversed() });
		await user.click(screen.getByRole('button', { name: 'Move aaa11111 to another status' }));
		expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([
			'review',
			'doing',
			'done',
			'rejected',
		]);
	});

	it('a column sorted by status draws its groups in that order, whatever the order of the cards in the answer', () => {
		const columns = reversed().map(entry =>
			entry.key === 'Doing'
				? {
						...entry,
						sort: 'status' as const,
						// the answer lists the doing card first: the board still opens with the review group
						cards: entry.cards.map(item => ({ ...item, group: item.status })),
					}
				: entry
		);
		setup({ columns });
		const order = Array.from(
			column('Doing').querySelectorAll('[role="separator"], [data-testid="kanban-card"]')
		).map(element => element.getAttribute('data-card-id') ?? element.getAttribute('aria-label'));
		expect(order).toEqual(['review, 1 card', 'eee55555', 'doing, 1 card', 'ccc33333']);
	});
});

describe('the Move to menu', () => {
	it('lists every other status grouped by column: a heading for a grouped column, none for a one-status column of the same name', async () => {
		const user = userEvent.setup();
		setup({ columns: sampleColumns() });
		await user.click(screen.getByRole('button', { name: 'Move aaa11111 to another status' }));
		expect(screen.queryAllByTestId('menu-heading')).toHaveLength(2);
		// one-status columns whose label differs from the status keep a heading: "In progress" > doing
		expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['doing', 'done']);
	});

	it('shows the column heading, then its statuses; the current status is left out', async () => {
		const user = userEvent.setup();
		setup();
		await user.click(screen.getByRole('button', { name: 'Move ccc33333 to another status' }));
		const menu = screen.getByRole('menu');
		expect(
			within(menu)
				.getAllByTestId('menu-heading')
				.map(h => h.textContent)
		).toEqual(['To do', 'Doing', 'Closed']);
		expect(
			within(menu)
				.getAllByRole('menuitem')
				.map(item => item.textContent)
		).toEqual(['todo', 'review', 'done', 'rejected']);
	});

	it('arrow keys cross the groups and Enter picks an exact status', async () => {
		const user = userEvent.setup();
		setup();
		await user.click(screen.getByRole('button', { name: 'Move aaa11111 to another status' }));
		// first item is "doing"; ArrowDown goes to "review"
		await user.keyboard('{ArrowDown}{Enter}');
		expect(onAction).toHaveBeenCalledWith(
			'moveCard',
			{ projectParam: 'p1', cardId: 'aaa11111', status: 'review' },
			{ body: { status: 'review' } }
		);
	});
});

describe('Configure columns', () => {
	const answerAfterSave = (): Response => jsonResponse(grouped({ version: 'g2' }));

	it('is offered with the layout, not in readOnly and not when the answer has no layout', async () => {
		setup({ columns: undefined });
		await screen.findByTestId('kanban-column-Doing');
		expect(screen.getByRole('button', { name: /Configure columns/ })).toBeInTheDocument();
	});

	it('is not offered for a read only board', () => {
		setup({ readOnly: true });
		expect(screen.queryByTestId('kanban-configure')).toBeNull();
	});

	it('is not offered when the answer does not carry the layout (an older module)', async () => {
		stubFetch(() => jsonResponse({ columns: groupedColumns(), version: 'g1', hasCards: true }));
		setup({ columns: undefined });
		await screen.findByTestId('kanban-column-Doing');
		expect(screen.queryByTestId('kanban-configure')).toBeNull();
	});

	async function open() {
		const user = userEvent.setup();
		setup({ columns: undefined });
		await screen.findByTestId('kanban-column-Doing');
		await user.click(screen.getByTestId('kanban-configure'));
		return user;
	}

	it('opens the editor with the stored columns, their statuses, and one muted line naming the hidden statuses', async () => {
		await open();
		const editor = screen.getByRole('dialog', { name: 'Configure columns' });
		const rows = within(editor).getAllByTestId('columns-editor-column');
		expect(rows.map(row => (within(row).getByRole('textbox') as HTMLInputElement).value)).toEqual([
			'To do',
			'Doing',
			'Closed',
		]);
		expect(within(rows[1]!).getByTestId('columns-editor-chip-review')).toBeInTheDocument();
		// a hidden status is no chip and no box: one muted line at the bottom of the list
		expect(screen.queryByTestId('columns-editor-chip-parked')).toBeNull();
		expect(screen.queryByTestId('columns-editor-unmapped')).toBeNull();
		const hidden = screen.getByTestId('columns-editor-hidden');
		expect(hidden).toHaveTextContent('Hidden (no column): parked');
		expect(hidden.className).toMatch(/\btext-muted\b/);
		expect(screen.queryByText(/Unmapped/)).toBeNull();
		// the board stays drawn behind the dialog
		expect(screen.getByTestId('kanban-column-Doing')).toBeInTheDocument();
		expect(screen.getByRole('dialog', { name: 'Configure columns' })).toBe(editor);
	});

	it('"Open in Tasks" and "Configure columns" are two buttons of the same toolbar: same look, same height', async () => {
		stubFetch(() => jsonResponse(grouped({ tasksHref: '/modules/task/tasks/p/p1' })));
		setup({ columns: undefined });
		await screen.findByTestId('kanban-column-Doing');

		const link = screen.getByRole('link', { name: 'Open in Tasks' });
		const configure = screen.getByTestId('kanban-configure');
		expect(link.className).toBe(configure.className);
	});

	it('Cancel closes the editor and sends nothing', async () => {
		const { calls } = stubFetch(() => jsonResponse(grouped()));
		const user = await open();
		const before = calls.length;
		await user.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(screen.queryByRole('dialog', { name: 'Configure columns' })).toBeNull();
		expect(screen.getByTestId('kanban-column-Doing')).toBeInTheDocument();
		expect(calls.filter(call => call.method !== 'GET')).toHaveLength(0);
		expect(calls.length).toBe(before);
	});

	it('add, rename, reorder with the buttons, delete, assign with the select: Save sends the whole layout and reloads the board', async () => {
		const { calls } = stubFetch(call => (call.method === 'PUT' ? answerAfterSave() : jsonResponse(grouped())));
		const user = await open();

		await user.click(screen.getByRole('button', { name: 'Add column' }));
		const rows = (): HTMLElement[] => screen.getAllByTestId('columns-editor-column');
		expect(rows()).toHaveLength(4);
		const fresh = within(rows()[3]!).getByRole('textbox') as HTMLInputElement;
		expect(fresh.value).toBe('New column');
		await user.clear(fresh);
		await user.type(fresh, 'Waiting');
		// show "parked" (hidden) in the new column with its "Add status" select
		await user.selectOptions(screen.getByRole('combobox', { name: 'Add a status to column Waiting' }), 'parked');
		// move the new column up twice: it ends second
		await user.click(screen.getByRole('button', { name: 'Move column Waiting up' }));
		await user.click(screen.getByRole('button', { name: 'Move column Waiting up' }));
		expect(rows().map(row => (within(row).getByRole('textbox') as HTMLInputElement).value)).toEqual([
			'To do',
			'Waiting',
			'Doing',
			'Closed',
		]);
		// delete "To do": its status is hidden
		await user.click(screen.getByRole('button', { name: 'Delete column To do' }));
		expect(screen.getByTestId('columns-editor-hidden')).toHaveTextContent('Hidden (no column): todo');

		await user.click(screen.getByRole('button', { name: 'Save' }));

		await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Configure columns' })).toBeNull());
		const put = calls.find(call => call.method === 'PUT')!;
		expect(put.url.pathname).toBe('/api/modules/task/board/config');
		expect(put.url.searchParams.get('project')).toBe('p1');
		expect(JSON.parse(put.body!)).toEqual({
			columns: [
				{ name: 'Waiting', statuses: ['parked'] },
				{ name: 'Doing', statuses: ['doing', 'review'] },
				{ name: 'Closed', statuses: ['done', 'rejected'] },
			],
		});
		// the board was fetched again after the save
		expect(calls.filter(call => call.method === 'GET').length).toBeGreaterThanOrEqual(2);
		expect(screen.getByTestId('kanban-column-Doing')).toBeInTheDocument();
	});

	it('a status chip dragged onto another column moves there', async () => {
		const user = await open();
		const rows = screen.getAllByTestId('columns-editor-column');
		const chip = within(rows[1]!).getByTestId('columns-editor-chip-review');
		const transfer = { setData: vi.fn(), effectAllowed: '' };

		fireEvent.dragStart(chip, { dataTransfer: transfer });
		fireEvent.dragOver(rows[0]!, { dataTransfer: transfer });
		fireEvent.drop(rows[0]!, { dataTransfer: transfer });
		expect(
			within(screen.getAllByTestId('columns-editor-column')[0]!).getByTestId('columns-editor-chip-review')
		).toBeInTheDocument();
		expect(
			within(screen.getAllByTestId('columns-editor-column')[1]!).queryByTestId('columns-editor-chip-review')
		).toBeNull();
		void user;
	});

	it('"Hide (no column)" in the select of a chip takes the status out of every column; "Add status" shows it again', async () => {
		const user = await open();
		const select = screen.getByRole('combobox', { name: 'Column of status review' });
		const labels = within(select)
			.getAllByRole('option')
			.map(option => option.textContent);
		expect(labels).toEqual(['To do', 'Doing', 'Closed', 'Hide (no column)']);

		await user.selectOptions(select, 'Hide (no column)');
		expect(screen.queryByTestId('columns-editor-chip-review')).toBeNull();
		expect(screen.getByTestId('columns-editor-hidden')).toHaveTextContent('Hidden (no column): review, parked');

		// every column offers the hidden statuses, in the project order
		const add = screen.getByRole('combobox', { name: 'Add a status to column Closed' });
		expect(
			within(add)
				.getAllByRole('option')
				.map(option => option.textContent)
		).toEqual(['Add status', 'review', 'parked']);
		await user.selectOptions(add, 'review');
		const closed = screen.getAllByTestId('columns-editor-column')[2]!;
		expect(within(closed).getByTestId('columns-editor-chip-review')).toBeInTheDocument();
		expect(screen.getByTestId('columns-editor-hidden')).toHaveTextContent('Hidden (no column): parked');
		// the select is back to its placeholder
		expect(screen.getByRole('combobox', { name: 'Add a status to column Closed' })).toHaveValue('');
	});

	it('no "Add status" select and no hidden line when every status is in a column', async () => {
		const user = await open();
		await user.selectOptions(screen.getByRole('combobox', { name: 'Add a status to column To do' }), 'parked');
		expect(screen.queryByRole('combobox', { name: /^Add a status to column/ })).toBeNull();
		expect(screen.queryByTestId('columns-editor-hidden')).toBeNull();
	});

	it('a column dragged by its handle onto another column is reordered', async () => {
		await open();
		const rows = screen.getAllByTestId('columns-editor-column');
		const handle = within(rows[2]!).getByTestId('columns-editor-handle');
		const transfer = { setData: vi.fn(), effectAllowed: '' };

		fireEvent.dragStart(handle, { dataTransfer: transfer });
		fireEvent.dragOver(rows[0]!, { dataTransfer: transfer });
		fireEvent.drop(rows[0]!, { dataTransfer: transfer });

		expect(
			screen
				.getAllByTestId('columns-editor-column')
				.map(row => (within(row).getByRole('textbox') as HTMLInputElement).value)
		).toEqual(['Closed', 'To do', 'Doing']);
	});

	it('the first column cannot move up, the last cannot move down', async () => {
		await open();
		expect(screen.getByRole('button', { name: 'Move column To do up' })).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Move column Closed down' })).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Move column Doing up' })).toBeEnabled();
	});

	it('a column with no status cannot be saved: Save is off and the editor names the column BEFORE any request (the route refuses it)', async () => {
		const { calls } = stubFetch(call => (call.method === 'PUT' ? answerAfterSave() : jsonResponse(grouped())));
		const user = await open();
		await user.click(screen.getByRole('button', { name: 'Add column' }));
		const name = within(screen.getAllByTestId('columns-editor-column')[3]!).getByRole('textbox');
		await user.clear(name);
		await user.type(name, 'planned');

		expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
		expect(screen.getByTestId('columns-editor-empty')).toHaveTextContent(
			'Column "planned" has no status: drag a status onto it, or delete the column.'
		);
		expect(calls.some(call => call.method === 'PUT')).toBe(false);

		// a status in it lifts the block, the message goes away
		await user.selectOptions(screen.getByRole('combobox', { name: 'Add a status to column planned' }), 'parked');
		expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
		expect(screen.queryByTestId('columns-editor-empty')).toBeNull();
	});

	it('a new column is focused with its name selected, so the user types the name at once', async () => {
		const user = await open();
		await user.click(screen.getByRole('button', { name: 'Add column' }));

		const name = within(screen.getAllByTestId('columns-editor-column')[3]!).getByRole(
			'textbox'
		) as HTMLInputElement;
		expect(name).toHaveFocus();
		expect(name.selectionStart).toBe(0);
		expect(name.selectionEnd).toBe(name.value.length);
	});

	it('the empty column itself says it, where the user looks (not only a message at the bottom), and Save says why it is off', async () => {
		const user = await open();
		await user.click(screen.getByRole('button', { name: 'Add column' }));

		const row = screen.getAllByTestId('columns-editor-column')[3]!;
		expect(within(row).getByTestId('columns-editor-column-empty')).toHaveTextContent(
			'No status yet: drag one here or pick this column in a status list.'
		);
		expect(row).toHaveAttribute('data-empty', 'true');
		expect(screen.getByRole('button', { name: 'Save' })).toHaveAccessibleDescription(
			'1 column has no status: fill or delete it to save'
		);
		// a filled column is not marked
		expect(screen.getAllByTestId('columns-editor-column')[0]).not.toHaveAttribute('data-empty');
	});

	it('a status chip never grows wider than its column: a long column name is cut, not overflowing', async () => {
		const user = await open();
		await user.click(screen.getByRole('button', { name: 'Add column' }));
		const name = within(screen.getAllByTestId('columns-editor-column')[3]!).getByRole('textbox');
		await user.clear(name);
		await user.type(name, 'A very long column name that goes on and on');

		const chip = screen.getByTestId('columns-editor-chip-todo');
		expect(chip.className).toContain('max-w-full');
	});

	it('several empty columns are all named; deleting them lifts the block', async () => {
		const user = await open();
		await user.click(screen.getByRole('button', { name: 'Add column' }));
		await user.click(screen.getByRole('button', { name: 'Add column' }));

		expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
		const text = screen.getByTestId('columns-editor-empty').textContent ?? '';
		expect(text).toContain('Column "New column" has no status');
		expect(text).toContain('Column "New column 2" has no status');

		await user.click(screen.getByRole('button', { name: 'Delete column New column 2' }));
		await user.click(screen.getByRole('button', { name: 'Delete column New column' }));
		expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
	});

	it('a refused save keeps the editor open, shows the route message and hint in an alert, and the draft is kept', async () => {
		stubFetch(call =>
			call.method === 'PUT'
				? jsonResponse(
						{
							error: '/x/config.yml: board.columns[3].name: "Doing" is already the name of board.columns[1].',
							hint: 'Give each column its own name.',
						},
						400
					)
				: jsonResponse(grouped())
		);
		const user = await open();
		await user.click(screen.getByRole('button', { name: 'Add column' }));
		const rows = screen.getAllByTestId('columns-editor-column');
		const name = within(rows[3]!).getByRole('textbox') as HTMLInputElement;
		await user.clear(name);
		await user.type(name, 'Doing');
		// a column must hold a status to be saved: put "parked" in it, the duplicate name is what the route refuses
		// (two columns are now both called "Doing": the "Add status" select of the fourth row)
		const adds = screen.getAllByRole('combobox', { name: 'Add a status to column Doing' });
		await user.selectOptions(adds[1]!, 'parked');

		await user.click(screen.getByRole('button', { name: 'Save' }));

		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('The columns were not saved');
		expect(alert).toHaveTextContent('board.columns[3].name');
		expect(alert).toHaveTextContent('Give each column its own name.');
		expect(screen.getByRole('dialog', { name: 'Configure columns' })).toBeInTheDocument();
		expect(
			(within(screen.getAllByTestId('columns-editor-column')[3]!).getByRole('textbox') as HTMLInputElement).value
		).toBe('Doing');
		expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
	});

	it('Reset to default sends DELETE, reloads and closes; it is off when the board already is the default', async () => {
		const { calls } = stubFetch(call => (call.method === 'DELETE' ? answerAfterSave() : jsonResponse(grouped())));
		const user = await open();

		await user.click(screen.getByRole('button', { name: 'Reset to default' }));

		await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Configure columns' })).toBeNull());
		const del = calls.find(call => call.method === 'DELETE')!;
		expect(del.url.pathname).toBe('/api/modules/task/board/config');
		expect(del.body).toBeUndefined();
	});

	it('Reset is off on the default layout', async () => {
		stubFetch(() =>
			jsonResponse({
				columns: sampleColumns(),
				config: { isDefault: true, columns: [{ name: 'todo', statuses: ['todo'] }] },
				allStatuses: [{ name: 'todo' }],
				version: 'd1',
				hasCards: true,
			})
		);
		const user = userEvent.setup();
		setup({ columns: undefined });
		await screen.findByTestId('kanban-column-todo');
		await user.click(screen.getByTestId('kanban-configure'));
		expect(screen.getByRole('button', { name: 'Reset to default' })).toBeDisabled();
	});

	it('each column has a "Sort cards" select, starting from the stored sort; Save sends it, and leaves it out for the default order', async () => {
		const sorted = (): Response =>
			jsonResponse(
				grouped({ columns: sortedColumns(), config: { isDefault: false, columns: sortedLayout().columns } })
			);
		const { calls } = stubFetch(() => sorted());
		const user = await open();

		const doing = screen.getByRole('combobox', { name: 'Sort of column Doing' });
		expect(doing).toHaveValue('assignee');
		expect(screen.getByRole('combobox', { name: 'Sort of column To do' })).toHaveValue('');
		expect(
			within(doing)
				.getAllByRole('option')
				.map(option => option.textContent)
		).toEqual([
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
		expect(screen.getAllByText('Sort cards').length).toBe(3);

		await user.selectOptions(screen.getByRole('combobox', { name: 'Sort of column To do' }), 'priority');
		await user.selectOptions(screen.getByRole('combobox', { name: 'Sort of column Closed' }), '');
		await user.click(screen.getByRole('button', { name: 'Save' }));

		await waitFor(() => expect(calls.some(call => call.method === 'PUT')).toBe(true));
		expect(JSON.parse(calls.find(call => call.method === 'PUT')!.body!)).toEqual({
			columns: [
				{ name: 'To do', statuses: ['todo'], sort: 'priority' },
				{ name: 'Doing', statuses: ['doing', 'review'], sort: 'assignee' },
				{ name: 'Closed', statuses: ['done', 'rejected'] },
			],
		});
	});

	it('a renamed column keeps its sort label in step with its name', async () => {
		const user = await open();
		const name = within(screen.getAllByTestId('columns-editor-column')[0]!).getByRole('textbox');
		await user.clear(name);
		await user.type(name, 'Backlog');
		expect(screen.getByRole('combobox', { name: 'Sort of column Backlog' })).toHaveValue('');
	});

	it('page mode (moveAction) configures the same way: the layout is saved by the component itself, not by a page action', async () => {
		const { calls } = stubFetch(call => (call.method === 'PUT' ? answerAfterSave() : jsonResponse(grouped())));
		const user = userEvent.setup();
		// the page gives the layout with its first columns (no first fetch is needed to configure)
		setup({
			config: { isDefault: false, columns: groupedLayout().columns },
			allStatuses: groupedLayout().allStatuses,
		});
		await user.click(screen.getByTestId('kanban-configure'));
		await user.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(calls.some(call => call.method === 'PUT')).toBe(true));
		expect(onAction).not.toHaveBeenCalled();
	});
});
