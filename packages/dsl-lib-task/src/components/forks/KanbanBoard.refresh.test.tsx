import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { groupedLayout } from '../../kanban/boardFixtures.js';
import { sampleColumns } from '../../kanban/boardFixtures.js';
import { FakeEventSource, jsonResponse, stubFetch } from '../../testHelpers.js';
import { KanbanBoard } from './KanbanBoard.js';

// The page gives `onRefresh` ($ctx.$refresh): the board is read again by reloading the page source `board`, whose answer comes
// back as new props. A board without it (contributed view) reads through the host's client (covered by KanbanBoard.live.test).

function boardAt(headline: string) {
	const columns = sampleColumns();
	columns[0]!.cards[0]!.headline = headline;
	return columns;
}

beforeEach(() => {
	FakeEventSource.reset();
	vi.stubGlobal('EventSource', FakeEventSource);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function view(props: Partial<React.ComponentProps<typeof KanbanBoard>>) {
	return (
		<KanbanBoard columns={sampleColumns()} version="v1" projectParam="p1" moveAction="moveCard" onAction={vi.fn()} {...props} />
	);
}

describe('KanbanBoard onRefresh', () => {
	it('a version event reloads the board source, sends no request of its own and adopts the new props', async () => {
		const { calls } = stubFetch(() => jsonResponse({}));
		const onRefresh = vi.fn().mockResolvedValue(undefined);
		const { rerender } = render(view({ onRefresh }));

		act(() => FakeEventSource.last().emit('version', 'v2'));

		await waitFor(() => expect(onRefresh).toHaveBeenCalledWith('board'));
		rerender(view({ onRefresh, columns: boardAt('Renamed by the page'), version: 'v2' }));
		expect(await screen.findByText('Renamed by the page')).toBeInTheDocument();
		expect(calls).toHaveLength(0);
	});

	it('a version event with the current value reloads nothing', () => {
		const onRefresh = vi.fn().mockResolvedValue(undefined);
		render(view({ onRefresh }));

		act(() => FakeEventSource.last().emit('version', 'v1'));

		expect(onRefresh).not.toHaveBeenCalled();
	});

	it('new props with the version already shown are ignored (nothing asked for them)', async () => {
		stubFetch(() => jsonResponse({}));
		const onRefresh = vi.fn().mockResolvedValue(undefined);
		const { rerender } = render(view({ onRefresh }));

		rerender(view({ onRefresh, columns: boardAt('Same version'), version: 'v1' }));
		expect(screen.queryByText('Same version')).toBeNull();
	});

	it('a save refreshes the board source and adopts the new props even with the same version', async () => {
		stubFetch(() => jsonResponse({}));
		const onRefresh = vi.fn().mockResolvedValue(undefined);
		const onAction = vi.fn().mockResolvedValue({ ok: true });
		const layout = groupedLayout();
		const config = { isDefault: false, columns: layout.columns };
		const base = { onRefresh, onAction, config, allStatuses: layout.allStatuses, saveLayoutAction: 'saveBoardLayout' };
		const { rerender } = render(view(base));
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure columns' }));
		await user.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(onRefresh).toHaveBeenCalledWith('board'));

		rerender(view({ ...base, columns: boardAt('After the save'), version: 'v1' }));

		expect(await screen.findByText('After the save')).toBeInTheDocument();
	});

	it('a refresh that rejects keeps the cards and says why, with the fix', async () => {
		const onRefresh = vi.fn().mockRejectedValue(new Error('source board is unknown'));
		render(view({ onRefresh }));

		act(() => FakeEventSource.last().emit('version', 'v2'));

		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('The board could not be refreshed');
		expect(alert).toHaveTextContent('source board is unknown');
		expect(screen.getByText('Write the spec')).toBeInTheDocument();
	});

	it('does not replace the cards while one is dragged across a refresh, and applies the new props when the drag ends', async () => {
		const onRefresh = vi.fn().mockResolvedValue(undefined);
		const { rerender } = render(view({ onRefresh }));
		const card = document.querySelector('[data-card-id="aaa11111"]') as HTMLElement;
		fireEvent.dragStart(card, { dataTransfer: { setData: vi.fn(), effectAllowed: '' } });

		act(() => FakeEventSource.last().emit('version', 'v2'));
		await waitFor(() => expect(onRefresh).toHaveBeenCalled());
		rerender(view({ onRefresh, columns: boardAt('Renamed under your hand'), version: 'v2' }));
		expect(screen.queryByText('Renamed under your hand')).toBeNull();
		expect(document.querySelector('[data-card-id="aaa11111"]')).toBe(card);

		fireEvent.dragEnd(card);

		expect(await screen.findByText('Renamed under your hand')).toBeInTheDocument();
	});
});
