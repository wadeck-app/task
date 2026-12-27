import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AbExperiments } from '@wadeck-app/dsl-ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sortedColumns, sortedLayout } from '../../kanban/boardFixtures.js';
import { FINISHED_FOR_OPTIONS } from '../../kanban/boardModel.js';
import { deferred, FakeEventSource } from '../../testHelpers.js';
import { createBoardHost } from '../../testBoardHost.js';
import type { BoardAnswer, BoardHost, HostCall } from '../../testBoardHost.js';
import { KanbanBoard } from './KanbanBoard.js';

// `board.finishedFor` (decision D23): how long a task in a finished (terminal) status stays on the board.

function answer(extra: Record<string, unknown> = {}, finishedFor: unknown = '1d'): BoardAnswer {
	return {
		columns: sortedColumns(),
		config: {
			isDefault: false,
			columns: sortedLayout().columns,
			...(finishedFor === undefined ? {} : { finishedFor }),
		},
		allStatuses: sortedLayout().allStatuses,
		version: 'f1',
		...extra,
	} as BoardAnswer;
}

let host: BoardHost;

beforeEach(() => {
	FakeEventSource.reset();
	vi.stubGlobal('EventSource', FakeEventSource);
	window.localStorage.clear();
	host = createBoardHost();
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** The page gives the first answer as props; the host runs the actions. */
function mount(first: BoardAnswer = answer(), extra?: Record<string, unknown>, h: BoardHost = host) {
	return render(<h.Host first={first} extra={extra}>{props => <KanbanBoard {...(props as unknown as React.ComponentProps<typeof KanbanBoard>)} />}</h.Host>);
}

async function setup(first: BoardAnswer = answer(), extra?: Record<string, unknown>) {
	mount(first, extra);
	await screen.findByTestId('kanban-column-Doing');
}

const layoutCalls = (): HostCall[] => host.calls.filter(call => call.name === 'saveBoardLayout');
const putBody = (): Record<string, unknown> => layoutCalls()[0]!.body as Record<string, unknown>;
const LABELS = ['No limit', '1 hour', '4 hours', '8 hours', '1 day', '2 days', '7 days', '14 days'];

describe('finishedFor in the model', () => {
	it('offers No limit then the seven windows, in order', () => {
		expect(FINISHED_FOR_OPTIONS.map(option => option.label)).toEqual(LABELS);
		expect(FINISHED_FOR_OPTIONS.map(option => option.value)).toEqual([
			'none',
			'1h',
			'4h',
			'8h',
			'1d',
			'2d',
			'7d',
			'14d',
		]);
	});

	it('an unknown value in the answer is dropped: the controls say No limit', async () => {
		await setup(answer({}, 'forever'));
		expect(screen.getByRole('combobox', { name: 'Finished tasks shown for' })).toHaveValue('none');
	});
});

describe('Configure columns: Show finished tasks for', () => {
	async function open() {
		const user = userEvent.setup();
		await setup();
		await user.click(screen.getByTestId('kanban-configure'));
		return user;
	}
	const select = (): HTMLElement => screen.getByRole('combobox', { name: 'Show finished tasks for' });

	it('one board-level select above the columns, starting from the stored value, with a muted hint', async () => {
		await open();
		expect(select()).toHaveValue('1d');
		expect(
			within(select())
				.getAllByRole('option')
				.map(option => option.textContent)
		).toEqual(LABELS);
		const editor = screen.getByRole('dialog', { name: 'Configure columns' });
		const order = Array.from(
			editor.querySelectorAll(
				'select[aria-label="Show finished tasks for"], [data-testid="columns-editor-column"]'
			)
		);
		expect(order[0]).toBe(select());
		// The toolbar tooltip repeats this text as a description: the editor hint is the paragraph.
		const hint = screen
			.getAllByText(
				'Applies to tasks in a finished (terminal) status, counted from the moment they became finished.'
			)
			.find(element => element.tagName === 'P')!;
		expect(hint.className).toMatch(/\btext-muted\b/);
	});

	it('Save sends finishedFor in the same PUT as the columns', async () => {
		const user = await open();
		await user.selectOptions(select(), '2 days');
		await user.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(layoutCalls()).toHaveLength(1));
		expect(putBody()).toEqual({ columns: sortedLayout().columns, finishedFor: '2d' });
	});

	it('No limit leaves finishedFor out of the PUT', async () => {
		const user = await open();
		await user.selectOptions(select(), 'No limit');
		await user.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(layoutCalls()).toHaveLength(1));
		expect(putBody()).toEqual({ columns: sortedLayout().columns });
	});

	it('the toolbar control stays drawn behind the dialog, switched off', async () => {
		await open();
		expect(screen.getByRole('combobox', { name: 'Finished tasks shown for', hidden: true })).toBeDisabled();
	});
});

describe('the toolbar control "Finished tasks shown for"', () => {
	const toolbar = (): HTMLElement => screen.getByRole('combobox', { name: 'Finished tasks shown for' });

	it('saves at once with the current layout', async () => {
		const user = userEvent.setup();
		await setup();
		expect(toolbar()).toHaveValue('1d');
		await user.selectOptions(toolbar(), '7d');
		await waitFor(() => expect(layoutCalls()).toHaveLength(1));
		expect(putBody()).toEqual({ columns: sortedLayout().columns, finishedFor: '7d' });
	});

	it('No limit sends the columns only', async () => {
		const user = userEvent.setup();
		await setup();
		await user.selectOptions(toolbar(), 'none');
		await waitFor(() => expect(layoutCalls()).toHaveLength(1));
		expect(putBody()).toEqual({ columns: sortedLayout().columns });
	});

	it('is busy (not greyed, no extra text) while saving; a refused save shows the route message and hint', async () => {
		const pending = deferred<unknown>();
		host = createBoardHost({ respond: () => pending.promise });
		const user = userEvent.setup();
		await setup();
		await user.selectOptions(toolbar(), '4h');

		expect(toolbar()).toHaveAttribute('aria-busy', 'true');
		expect(toolbar()).toBeEnabled();
		expect(screen.queryByTestId('kanban-finished-pending')).toBeNull();

		pending.resolve({ error: 'board.finishedFor: "4h" is refused. Use one of 1h, ...' });
		const alert = await screen.findByText(/The finished tasks setting was not saved/);
		expect(alert).toHaveTextContent('board.finishedFor');
		expect(alert).toHaveTextContent('Use one of 1h');
		expect(toolbar()).not.toHaveAttribute('aria-busy');
		expect(toolbar()).toBeEnabled();
	});

	it('is absent when read only, and when the answer has no layout', async () => {
		const first = mount(answer(), { readOnly: true });
		await screen.findByTestId('kanban-column-Doing');
		expect(screen.queryByRole('combobox', { name: 'Finished tasks shown for' })).toBeNull();
		first.unmount();

		await setup({ columns: sortedColumns(), version: 'f1' });
		expect(screen.queryByRole('combobox', { name: 'Finished tasks shown for' })).toBeNull();
	});
});

describe('finishedNote', () => {
	it('is ONE muted status line, under the hidden note when both exist', async () => {
		await setup(
			answer({
				hiddenNote: '1 task is in a status with no column and is not shown: parked (1).',
				finishedNote: '3 finished tasks older than 1 day are hidden.',
			})
		);
		const line = screen.getByTestId('kanban-finished-note');
		expect(line).toHaveTextContent('3 finished tasks older than 1 day are hidden.');
		expect(line).toHaveAttribute('role', 'status');
		expect(line.className).toBe(screen.getByTestId('kanban-hidden-note').className);
		expect(screen.getByTestId('kanban-hidden-note').nextElementSibling).toBe(line);
	});

	it('the page gives the first one as a prop; null draws nothing', () => {
		const first = mount(answer(), { finishedNote: '2 finished tasks have no date and are shown.' });
		expect(screen.getByTestId('kanban-finished-note')).toHaveTextContent('no date');
		first.unmount();
		mount(answer(), { finishedNote: null });
		expect(screen.queryByTestId('kanban-finished-note')).toBeNull();
	});
});
