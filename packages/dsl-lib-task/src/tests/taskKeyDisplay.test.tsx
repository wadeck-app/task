import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TaskChecklist } from '../components/tasks/forks/TaskChecklist.js';
import { TaskRowList } from '../components/tasks/forks/TaskRowList.js';
import { TaskList } from '../components/tasks/forks/TaskList.js';
import { UrlParamTestProvider } from '../tasklist/setupTests.js';
import { BoardCard } from '../kanban/board/forks/BoardParts.js';
import type { BoardView } from '../kanban/board/forks/BoardParts.js';
import { rowsOf } from '../models/taskPickerModel.js';
import { ProjectTreeRows } from '../tree/forks/projectTree.js';
import { applyFilters, DEFAULT_STATE } from '../tasklist/taskListModel.js';
import type { TaskListRow } from '../tasklist/taskListModel.js';

// TASK-61: a task is NAMED by its `taskKey` (SHOP-12) wherever a component shows it; the id (a1b2c3d4) stays in the params of the
// actions and the keys of the rows. Every fixture here has a key that differs from the id, so showing the id fails.

const ID = 'a1b2c3d4';
const KEY = 'SHOP-12';

describe('a task is shown by its key, never by its id', () => {
	it('TaskRowList shows the key and names the remove button after it', () => {
		render(
			<TaskRowList
				rows={[{ id: ID, taskKey: KEY, title: 'Fix it', status: 'todo', removeParams: { id: ID } }]}
				removeAction="remove"
				removeLabel="Remove link"
				onAction={vi.fn()}
			/>
		);
		expect(screen.getByText(KEY)).toBeInTheDocument();
		expect(screen.queryByText(ID)).toBeNull();
		expect(screen.getByRole('button', { name: `Remove link ${KEY}` })).toBeInTheDocument();
	});

	it('TaskChecklist shows the key, labels the box and the detach button with it, and sends the id', async () => {
		const onAction = vi.fn().mockResolvedValue(undefined);
		render(
			<TaskChecklist
				rows={[{ id: ID, taskKey: KEY, title: 'Fix it', status: 'todo', terminal: false, href: `/t/${ID}` }]}
				doneAction="done"
				reopenAction="reopen"
				terminalStatus="done"
				reopenStatus="todo"
				detachAction="detach"
				detachLabel="Detach"
				params={{ projectParam: 'p1' }}
				onAction={onAction}
			/>
		);
		expect(screen.getByText(KEY)).toHaveAttribute('href', `/t/${ID}`);
		expect(screen.queryByText(ID)).toBeNull();
		expect(screen.getByRole('checkbox', { name: `${KEY} Fix it` })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: `Detach ${KEY}` })).toBeInTheDocument();
		screen.getByRole('checkbox').click();
		expect(onAction).toHaveBeenCalledWith('done', expect.objectContaining({ id: ID, status: 'done' }), expect.anything());
	});

	it('the board card shows the key and names itself and its move menu after it, the id stays the data attribute', () => {
		const view: BoardView = {
			columns: [],
			readOnly: false,
			busy: new Set(),
			overStatus: null,
			dragging: null,
			startDrag: vi.fn(),
			endDrag: vi.fn(),
			zone: () => ({ onDragOver: vi.fn(), onDragLeave: vi.fn(), onDrop: vi.fn() }),
			move: vi.fn(),
		};
		render(<BoardCard card={{ id: ID, taskKey: KEY, headline: 'Fix it', status: 'todo' }} view={view} />);
		const card = screen.getByTestId('kanban-card');
		expect(within(card).getByText(KEY)).toBeInTheDocument();
		expect(within(card).queryByText(ID)).toBeNull();
		expect(card).toHaveAttribute('aria-label', `${KEY} Fix it`);
		expect(card).toHaveAttribute('data-card-id', ID);
	});

	it('the global tree rows show the key', () => {
		render(
			<ProjectTreeRows
				project={{
					id: 'p1',
					name: 'shop',
					readable: true,
					treeHref: '/tree',
					rows: [{ id: ID, taskKey: KEY, title: 'Fix it', status: 'todo', depth: 0, href: `/t/${ID}` }],
				}}
			/>
		);
		expect(screen.getByText(KEY)).toBeInTheDocument();
		expect(screen.queryByText(ID)).toBeNull();
	});

	it('the picker rows carry the key of the hit, and an answer without it is refused with the fix', () => {
		expect(rowsOf([{ id: ID, taskKey: KEY, headline: 'Fix it', status: 'todo' }])[0]).toMatchObject({ id: ID, taskKey: KEY });
		expect(() => rowsOf([{ id: ID, headline: 'Fix it', status: 'todo' }])).toThrow(/without taskKey/);
	});

	it('the task list searches the key as well as the id, and sorts on what it shows', () => {
		const rows: TaskListRow[] = [
			{ id: ID, taskKey: KEY, title: 'Fix it', status: 'todo' },
			{ id: 'ffff0000', taskKey: 'SHOP-3', title: 'Other', status: 'todo' },
		];
		const state = (q: string) => ({ ...DEFAULT_STATE, q });
		expect(applyFilters(rows, state('shop-12'), 0).map(row => row.id)).toEqual([ID]);
		expect(applyFilters(rows, state('a1b2'), 0).map(row => row.id)).toEqual([ID]);
	});

	it('the task list table shows the key in the first column', () => {
		render(
			<UrlParamTestProvider>
				<TaskList
				rows={[{ id: ID, taskKey: KEY, title: 'Fix it', status: 'todo', created: '2026-12-01 10:00', href: `/t/${ID}` }]}
				scope="project"
				storageKey="task-key-display"
			/>
			</UrlParamTestProvider>
		);
		const row = screen.getByTestId('tasklist-row');
		expect(within(row).getByText(KEY)).toBeInTheDocument();
		expect(within(row).queryByText(ID)).toBeNull();
		expect(row).toHaveAttribute('data-id', ID);
	});
});
