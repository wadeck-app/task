import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groupedColumns, groupedLayout } from '../../kanban/boardFixtures.js';
import { FakeEventSource, jsonResponse, stubFetch } from '../../testHelpers.js';
import { KanbanBoard } from './KanbanBoard.js';

// The four saves of the board (columns and cards): a page that names the actions gets them run by the host runner, with the
// body; a board that is not given them (contributed view) goes through the injected client (covered by the other board tests).

let calls: ReturnType<typeof stubFetch>['calls'];
let onAction: ReturnType<typeof vi.fn<(...args: any[]) => unknown>>;

function answer() {
	return {
		columns: groupedColumns(),
		config: { isDefault: false, columns: groupedLayout().columns },
		allStatuses: groupedLayout().allStatuses,
		version: 'v1',
	};
}

beforeEach(() => {
	FakeEventSource.reset();
	vi.stubGlobal('EventSource', FakeEventSource);
	window.localStorage.clear();
	onAction = vi.fn<(...args: any[]) => unknown>().mockResolvedValue({ ok: true });
	calls = stubFetch(() => jsonResponse(answer())).calls;
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function setup(extra: Partial<React.ComponentProps<typeof KanbanBoard>> = {}) {
	return render(
		<KanbanBoard
			columns={answer().columns}
			config={answer().config}
			allStatuses={answer().allStatuses}
			version="v1"
			projectParam="p1"
			moveAction="moveCard"
			saveLayoutAction="saveBoardLayout"
			resetLayoutAction="resetBoardLayout"
			saveCardsAction="saveBoardCards"
			resetCardsAction="resetBoardCards"
			onAction={onAction}
			{...extra}
		/>
	);
}

const writes = (): string[] => calls.filter(call => call.method !== 'GET').map(call => call.method);

describe('board saves given as page actions', () => {
	it('Save columns runs saveBoardLayout with the project and the body, and sends no request of its own', async () => {
		setup();
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure columns' }));
		await user.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Configure columns' })).toBeNull());
		const [name, params, options] = onAction.mock.calls[0]!;
		expect(name).toBe('saveBoardLayout');
		expect(params).toMatchObject({ projectParam: 'p1' });
		expect(options.body).toEqual({ columns: expect.any(Array) });
		expect(writes()).toEqual([]);
		// the board is read again after the save
		expect(calls.filter(call => call.method === 'GET').length).toBeGreaterThanOrEqual(1);
	});

	it('Reset columns runs resetBoardLayout without a body', async () => {
		setup();
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure columns' }));
		await user.click(screen.getByRole('button', { name: 'Reset to default' }));
		await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Configure columns' })).toBeNull());
		expect(onAction.mock.calls[0]![0]).toBe('resetBoardLayout');
		expect(onAction.mock.calls[0]![2]).toBeUndefined();
		expect(writes()).toEqual([]);
	});

	it('Save cards runs saveBoardCards with the layout as body', async () => {
		setup();
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure cards' }));
		await user.click(screen.getByRole('checkbox', { name: 'Show priority' }));
		await user.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Configure cards' })).toBeNull());
		const [name, params, options] = onAction.mock.calls[0]!;
		expect(name).toBe('saveBoardCards');
		expect(params).toMatchObject({ projectParam: 'p1' });
		expect(options.body).toEqual(expect.objectContaining({ fields: expect.any(Array) }));
		expect(writes()).toEqual([]);
	});

	it('Reset cards runs resetBoardCards', async () => {
		setup({ config: { isDefault: false, columns: groupedLayout().columns, card: { titleLines: 1, fields: [{ field: 'id' }] } } });
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure cards' }));
		await user.click(screen.getByRole('button', { name: 'Reset to the usual card' }));
		await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Configure cards' })).toBeNull());
		expect(onAction.mock.calls[0]![0]).toBe('resetBoardCards');
		expect(writes()).toEqual([]);
	});

	it('a refused action keeps the editor open with the reason of the failure', async () => {
		onAction.mockResolvedValue({ error: 'Column "x" is unknown', status: 400 });
		setup();
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure columns' }));
		await user.click(screen.getByRole('button', { name: 'Save' }));
		const alert = await screen.findByText(/The columns were not saved: Column "x" is unknown/);
		expect(alert).toBeInTheDocument();
		expect(screen.getByRole('dialog', { name: 'Configure columns' })).toBeInTheDocument();
		expect(writes()).toEqual([]);
	});

	it('a refused action without words says so and names the check', async () => {
		onAction.mockResolvedValue(false);
		setup({ config: { isDefault: false, columns: groupedLayout().columns, card: { titleLines: 1, fields: [{ field: 'id' }] } } });
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure cards' }));
		await user.click(screen.getByRole('button', { name: 'Reset to the usual card' }));
		expect(await screen.findByText(/The cards were not reset: The server gave no reason/)).toBeInTheDocument();
	});
});
