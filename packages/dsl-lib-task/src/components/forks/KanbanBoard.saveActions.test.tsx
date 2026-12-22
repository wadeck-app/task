import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groupedColumns, groupedLayout } from '../../kanban/boardFixtures.js';
import { FakeEventSource } from '../../testHelpers.js';
import { createBoardHost } from '../../testBoardHost.js';
import type { BoardAnswer, BoardHost, HostCall } from '../../testBoardHost.js';
import { KanbanBoard } from './KanbanBoard.js';

// The four saves of the board (columns and cards) are page actions run by the host runner, with the body; the board is then
// read again through `onRefresh`. The board has no client of its own: nothing else is sent.

let host: BoardHost;
let respond: ((call: HostCall) => unknown) | undefined;

function answer(): BoardAnswer {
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
	respond = undefined;
	host = createBoardHost({ respond: call => (respond ? respond(call) : { ok: true }), answer });
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function setup(extra: Record<string, unknown> = {}) {
	return render(<host.Host first={answer()}>{props => <KanbanBoard {...(props as unknown as React.ComponentProps<typeof KanbanBoard>)} {...extra} />}</host.Host>);
}

describe('board saves given as page actions', () => {
	it('Save columns runs saveBoardLayout with the project and the body, then reloads the board source', async () => {
		setup();
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure columns' }));
		await user.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Configure columns' })).toBeNull());
		expect(host.calls).toHaveLength(1);
		expect(host.calls[0]).toMatchObject({ name: 'saveBoardLayout', params: { projectParam: 'p1' } });
		expect(host.calls[0]!.body).toEqual({ columns: expect.any(Array) });
		// the board is read again after the save
		expect(host.refreshes).toEqual(['board']);
	});

	it('Reset columns runs resetBoardLayout without a body', async () => {
		setup();
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure columns' }));
		await user.click(screen.getByRole('button', { name: 'Reset to default' }));
		await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Configure columns' })).toBeNull());
		expect(host.calls).toHaveLength(1);
		expect(host.calls[0]!.name).toBe('resetBoardLayout');
		expect(host.calls[0]!.body).toBeUndefined();
	});

	it('Save cards runs saveBoardCards with the layout as body', async () => {
		setup();
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure cards' }));
		await user.click(screen.getByRole('checkbox', { name: 'Show priority' }));
		await user.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Configure cards' })).toBeNull());
		expect(host.calls[0]).toMatchObject({ name: 'saveBoardCards', params: { projectParam: 'p1' } });
		expect(host.calls[0]!.body).toEqual(expect.objectContaining({ fields: expect.any(Array) }));
	});

	it('Reset cards runs resetBoardCards', async () => {
		setup({ config: { isDefault: false, columns: groupedLayout().columns, card: { titleLines: 1, fields: [{ field: 'id' }] } } });
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure cards' }));
		await user.click(screen.getByRole('button', { name: 'Reset to the usual card' }));
		await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Configure cards' })).toBeNull());
		expect(host.calls[0]!.name).toBe('resetBoardCards');
	});

	it('a refused action keeps the editor open with the reason of the failure', async () => {
		respond = () => ({ error: 'Column "x" is unknown', status: 400 });
		setup();
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure columns' }));
		await user.click(screen.getByRole('button', { name: 'Save' }));
		const alert = await screen.findByText(/The columns were not saved: Column "x" is unknown/);
		expect(alert).toBeInTheDocument();
		expect(screen.getByRole('dialog', { name: 'Configure columns' })).toBeInTheDocument();
		expect(host.refreshes).toEqual([]);
	});

	it('a refused action without words says so and names the check', async () => {
		respond = () => false;
		setup({ config: { isDefault: false, columns: groupedLayout().columns, card: { titleLines: 1, fields: [{ field: 'id' }] } } });
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure cards' }));
		await user.click(screen.getByRole('button', { name: 'Reset to the usual card' }));
		expect(await screen.findByText(/The cards were not reset: The server gave no reason/)).toBeInTheDocument();
	});
});
