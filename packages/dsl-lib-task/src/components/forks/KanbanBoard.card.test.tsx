import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groupedColumns, groupedLayout } from '../../kanban/boardFixtures.js';
import { FakeEventSource } from '../../testHelpers.js';
import { createBoardHost } from '../../testBoardHost.js';
import type { BoardAnswer, BoardHostOptions } from '../../testBoardHost.js';
import { KanbanBoard } from './KanbanBoard.js';

// The layout of the cards (`config.card`): drawn by the board, edited with "Configure cards" (the saveCardsAction / resetCardsAction page actions).

let host: ReturnType<typeof createBoardHost>;
let stored: Record<string, unknown> | undefined;

function answer(): BoardAnswer {
	return {
		columns: groupedColumns().map(column => ({
			...column,
			cards: column.cards.map(card => ({
				...card,
				assignee: 'Ada Lovelace',
				priority: 'high',
				priorityText: 'High',
			})),
		})),
		config: {
			isDefault: false,
			columns: groupedLayout().columns,
			...(stored === undefined ? {} : { card: stored }),
		},
		allStatuses: groupedLayout().allStatuses,
		version: stored === undefined ? 'v1' : 'v2',
	};
}

beforeEach(() => {
	stored = undefined;
	FakeEventSource.reset();
	vi.stubGlobal('EventSource', FakeEventSource);
	window.localStorage.clear();
	host = makeHost();
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** The page: its saveBoardCards / resetBoardCards actions store (or drop) the layout, and the board source answers it back. */
function makeHost(respond?: BoardHostOptions['respond']) {
	return createBoardHost({
		answer,
		respond:
			respond ??
			(call => {
				if (call.name === 'saveBoardCards') {
					stored = call.body as Record<string, unknown>;
				} else if (call.name === 'resetBoardCards') {
					stored = undefined;
				}
				return {};
			}),
	});
}

function setup(card?: unknown, extra: Record<string, unknown> = {}) {
	const first = answer();
	return render(
		<host.Host
			first={{
				...first,
				config: { isDefault: false, columns: groupedLayout().columns, ...(card === undefined ? {} : { card }) },
			}}
			extra={extra}
		>
			{props => <KanbanBoard {...(props as unknown as React.ComponentProps<typeof KanbanBoard>)} />}
		</host.Host>
	);
}

const cards = (): HTMLElement[] => screen.getAllByTestId('kanban-card');

describe('the board draws the saved card layout', () => {
	it('without a layout the cards look as before (priority pill, assignee text, id)', () => {
		setup();
		const first = cards()[0]!;
		expect(within(first).getByText('aaa11111')).toBeInTheDocument();
		expect(within(first).getByText('High')).toBeInTheDocument();
		expect(within(first).queryByTestId('card-meta')).toBeNull();
	});

	it('with a layout the cards draw its fields in order', () => {
		setup({
			titleLines: 3,
			fields: [
				{ field: 'assignee', style: 'initials' },
				{ field: 'priority', style: 'dot' },
			],
		});
		const first = cards()[0]!;
		expect(
			within(first)
				.getAllByTestId(/^card-field-/)
				.map(el => el.getAttribute('data-testid'))
		).toEqual(['card-field-assignee', 'card-field-priority']);
		expect(within(first).getByTestId('card-field-assignee')).toHaveTextContent('AL');
		expect(within(first).getByTestId('kanban-card-title')).toHaveClass('line-clamp-3');
	});

	it('status auto follows the column: shown in the column that groups statuses only', () => {
		setup({ fields: [{ field: 'status' }] });
		const doing = screen.getByTestId('kanban-column-Doing');
		expect(within(doing).getAllByTestId('card-field-status')).toHaveLength(2);
		expect(within(screen.getByTestId('kanban-column-To do')).queryByTestId('card-field-status')).toBeNull();
	});
});

describe('Configure cards', () => {
	it('is a button next to Configure columns, with the same look', () => {
		setup();
		const cardsButton = screen.getByRole('button', { name: 'Configure cards' });
		const columnsButton = screen.getByRole('button', { name: 'Configure columns' });
		expect(cardsButton.className).toBe(columnsButton.className);
		expect(
			cardsButton.nextElementSibling === columnsButton || columnsButton.nextElementSibling === cardsButton
		).toBe(true);
	});

	it('is absent on a read-only board', () => {
		setup(undefined, { readOnly: true });
		expect(screen.queryByRole('button', { name: 'Configure cards' })).toBeNull();
	});

	it('opens the editor in a dialog over the board, with a preview of three cards', async () => {
		setup();
		await userEvent.setup().click(screen.getByRole('button', { name: 'Configure cards' }));
		expect(screen.getByRole('dialog', { name: 'Configure cards' })).toBeInTheDocument();
		// the board stays drawn behind it, and the other trigger is switched off
		expect(screen.getByTestId('kanban-column-Doing')).toBeInTheDocument();
		expect(screen.getAllByTestId('kanban-card-preview')).toHaveLength(3);
		expect(screen.getByRole('button', { name: 'Configure columns', hidden: true })).toBeDisabled();
	});

	it('Cancel goes back to the board without a request', async () => {
		setup();
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure cards' }));
		const before = host.calls.length;
		await user.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(screen.queryByRole('dialog', { name: 'Configure cards' })).toBeNull();
		expect(screen.getByTestId('kanban-column-Doing')).toBeInTheDocument();
		expect(host.calls.length).toBe(before);
	});

	it('Save runs saveBoardCards with the project and the layout, reloads the board source, and the board shows it', async () => {
		setup();
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure cards' }));
		await user.click(screen.getByRole('checkbox', { name: 'Show priority' }));
		await user.selectOptions(screen.getByRole('combobox', { name: 'Title lines' }), '1');
		await user.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Configure cards' })).toBeNull());
		const save = host.calls.find(call => call.name === 'saveBoardCards')!;
		expect(save.params).toMatchObject({ projectParam: 'p1' });
		expect(host.refreshes).toContain('board');
		expect(save.body).toEqual({
			titleLines: 1,
			fields: [{ field: 'id' }, { field: 'assignee' }, { field: 'status' }],
		});
		// The board is drawn from the saved layout: no priority, one title line.
		await waitFor(() => expect(within(cards()[0]!).getByTestId('kanban-card-title')).toHaveClass('line-clamp-1'));
		expect(within(cards()[0]!).queryByTestId('card-field-priority')).toBeNull();
		expect(within(cards()[0]!).getByTestId('card-field-assignee')).toHaveTextContent('Ada Lovelace');
	});

	it('Reset to the usual card runs resetBoardCards and the board is back to the usual card', async () => {
		stored = { titleLines: 1, fields: [{ field: 'priority' }] };
		setup(stored);
		const user = userEvent.setup();
		expect(within(cards()[0]!).queryByText('aaa11111')).toBeNull();
		await user.click(screen.getByRole('button', { name: 'Configure cards' }));
		await user.click(screen.getByRole('button', { name: 'Reset to the usual card' }));
		await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Configure cards' })).toBeNull());
		const reset = host.calls.find(call => call.name === 'resetBoardCards')!;
		expect(reset.params).toMatchObject({ projectParam: 'p1' });
		await waitFor(() => expect(within(cards()[0]!).getByText('aaa11111')).toBeInTheDocument());
	});

	it('a refused save stays in the editor with the message of the server', async () => {
		host = makeHost(() => ({ error: 'board.card.fields[0].style: "huge" is not a style of priority.', status: 400 }));
		setup();
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure cards' }));
		await user.click(screen.getByRole('checkbox', { name: 'Show created' }));
		await user.click(screen.getByRole('button', { name: 'Save' }));
		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('The cards were not saved');
		expect(alert).toHaveTextContent('"huge" is not a style of priority');
		expect(screen.getByRole('dialog', { name: 'Configure cards' })).toBeInTheDocument();
		// The draft is kept.
		expect(screen.getByRole('checkbox', { name: 'Show created' })).toBeChecked();
	});

	it('a refused reset says so', async () => {
		host = makeHost(() => ({ error: 'The board config could not be written.', status: 500 }));
		setup({ titleLines: 1 });
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure cards' }));
		await user.click(screen.getByRole('button', { name: 'Reset to the usual card' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('The cards were not reset');
	});

	it('picks up a layout saved elsewhere through the live refresh', async () => {
		setup();
		stored = { fields: [{ field: 'created' }] };
		const source = FakeEventSource.instances[0]!;
		source.emit('version', 'v2');
		await waitFor(() => expect(within(cards()[0]!).queryByText('High')).toBeNull());
	});
});
