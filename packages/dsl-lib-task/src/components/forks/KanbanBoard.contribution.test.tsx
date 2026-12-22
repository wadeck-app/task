import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groupedColumns, groupedLayout, sampleColumns } from '../../kanban/boardFixtures.js';
import { resetReported } from '../../reportOnce.js';
import { FakeEventSource } from '../../testHelpers.js';
import { createBoardHost } from '../../testBoardHost.js';
import type { BoardAnswer, BoardHost, HostCall } from '../../testBoardHost.js';
import { KanbanBoard } from './KanbanBoard.js';

// A contributed view feeds the board with its own sources and actions (props), like board-page.yaml does. The board never reads or
// writes by itself: what the view does not give is an authoring error shown on the board, never a silent fallback.

let host: BoardHost;
let respond: ((call: HostCall) => unknown) | undefined;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
	FakeEventSource.reset();
	vi.stubGlobal('EventSource', FakeEventSource);
	// The board owns no client: any request of its own would be a regression.
	fetchSpy = vi.fn(() => Promise.reject(new Error('the board must not fetch')));
	vi.stubGlobal('fetch', fetchSpy);
	window.localStorage.clear();
	respond = undefined;
	host = createBoardHost({ respond: call => (respond ? respond(call) : {}) });
});

afterEach(() => {
	resetReported();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const first = (extra: Partial<BoardAnswer> = {}): BoardAnswer => ({ columns: sampleColumns(), version: 'v1', ...extra });

/** The board inside the fake page of the contributed view; `extra` overrides (or removes, with undefined) what the page feeds. */
function setup(extra: Record<string, unknown> = {}, answer: BoardAnswer = first()) {
	return render(<host.Host first={answer}>{props => <KanbanBoard {...(props as unknown as React.ComponentProps<typeof KanbanBoard>)} {...extra} />}</host.Host>);
}

const column = (status: string): HTMLElement => screen.getByTestId(`kanban-column-${status}`);

/** Drags card `id` and drops it on the drop band of `status` (the bands exist only while a card is dragged). */
function dragTo(id: string, status: string): void {
	const card = document.querySelector(`[data-card-id="${id}"]`) as HTMLElement;
	const dataTransfer = { setData: vi.fn(), getData: vi.fn(() => id), effectAllowed: '', dropEffect: '' };
	fireEvent.dragStart(card, { dataTransfer });
	const target = screen.getByTestId(`kanban-drop-area-${status}`);
	fireEvent.dragOver(target, { dataTransfer });
	fireEvent.drop(target, { dataTransfer });
	fireEvent.dragEnd(card, { dataTransfer });
}

describe('KanbanBoard in a contributed view: the cards come from its source', () => {
	it('draws the cards of its columns at once, with no "Loading board" and no request of its own', () => {
		setup();

		expect(document.querySelector('[data-card-id="aaa11111"]')).not.toBeNull();
		expect(screen.queryByText('Loading board')).toBeNull();
		expect(screen.queryByRole('alert')).toBeNull();
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('an empty board shows the emptyText of the view', () => {
		const columns = sampleColumns().map(c => ({ ...c, cards: [], count: 0, hiddenCount: 0 }));
		setup({ emptyText: 'Nothing planned here' }, first({ columns }));

		expect(screen.getByText('Nothing planned here')).toBeInTheDocument();
	});

	it('readOnly from the view disables the moves', () => {
		setup({ readOnly: true });

		expect(document.querySelector('[data-card-id]')).not.toBeNull();
		expect(screen.queryByRole('button', { name: /Move/ })).toBeNull();
	});

	it('a failed reload of the source says why and keeps the cards; the next version brings the board', async () => {
		let fail = true;
		host = createBoardHost({
			answer: () => (fail ? Promise.reject(new Error('boom')) : first({ version: 'v3' })),
		});
		setup();
		act(() => FakeEventSource.last().emit('version', 'v2'));
		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('The board could not be refreshed');
		expect(alert).toHaveTextContent('boom');
		expect(document.querySelector('[data-card-id="aaa11111"]')).not.toBeNull();

		fail = false;
		act(() => FakeEventSource.last().emit('version', 'v3'));

		await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
		expect(host.refreshes).toEqual(['board', 'board']);
	});
});

describe('KanbanBoard in a contributed view: the move is the action the view names', () => {
	it('runs moveCard with the card, the project and {status} as body, then reloads the board source', async () => {
		setup();

		dragTo('aaa11111', 'doing');

		await waitFor(() => expect(host.refreshes).toEqual(['board']));
		expect(host.calls).toEqual([
			{ name: 'moveCard', params: { projectParam: 'p1', cardId: 'aaa11111', status: 'doing' }, body: { status: 'doing' } },
		]);
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('the Move menu runs the same action', async () => {
		setup();

		fireEvent.click(screen.getByRole('button', { name: 'Move aaa11111 to another status' }));
		fireEvent.click(screen.getByRole('menuitem', { name: 'done' }));

		await waitFor(() => expect(host.calls).toHaveLength(1));
		expect(host.calls[0]).toMatchObject({ name: 'moveCard', body: { status: 'done' } });
	});

	it('a refused move puts the card back and marks it (the page shows the reason)', async () => {
		respond = () => ({ error: 'status done needs a resolution', status: 409 });
		setup();

		dragTo('aaa11111', 'done');

		expect(await screen.findByTestId('kanban-move-failed')).toHaveTextContent('aaa11111');
		expect(column('todo').querySelector('[data-card-id="aaa11111"]')).not.toBeNull();
		expect(column('done').querySelector('[data-card-id="aaa11111"]')).toBeNull();
	});
});

describe('KanbanBoard in a contributed view: what the view forgot is said loudly', () => {
	it('no moveAction: an error names the prop and the YAML to add, and cards cannot be moved', () => {
		setup({ moveAction: undefined });

		const note = screen.getByText(/`moveAction` is not set/);
		expect(note).toHaveTextContent('KanbanBoard: `moveAction` is not set.');
		expect(note).toHaveTextContent('moveCard');
		expect(note).toHaveTextContent('$actions');
		expect(document.querySelector('[draggable="true"]')).toBeNull();
		expect(screen.queryByRole('button', { name: /Move/ })).toBeNull();
	});

	it('no onRefresh: an error names the prop at once, and a version event does not pretend to reload', () => {
		setup({ onRefresh: undefined });

		expect(screen.getByText(/`onRefresh` is not set/)).toHaveTextContent('$ctx.$refresh');
		act(() => FakeEventSource.last().emit('version', 'v2'));
		expect(host.refreshes).toEqual([]);
		expect(document.querySelector('[data-card-id="aaa11111"]')).not.toBeNull();
	});

	it('no columns: nothing is drawn and the error says which source to bind', () => {
		setup({ columns: undefined });

		expect(screen.getByText(/`columns` is not set/)).toHaveTextContent('columns: $sources.board.columns');
		expect(document.querySelector('[data-card-id]')).toBeNull();
		expect(screen.queryByText('Loading board')).toBeNull();
	});

	it('a save with no saveLayoutAction fails in the editor with the YAML to add, and runs nothing', async () => {
		const layout = groupedLayout();
		setup(
			{ saveLayoutAction: undefined },
			first({
				columns: groupedColumns(),
				config: { isDefault: false, columns: layout.columns },
				allStatuses: layout.allStatuses,
			})
		);
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: 'Configure columns' }));
		await user.click(screen.getByRole('button', { name: 'Save' }));

		const note = await screen.findByText(/The columns were not saved: KanbanBoard: `saveLayoutAction` is not set/);
		expect(note).toHaveTextContent('saveBoardLayout');
		expect(screen.getByRole('dialog', { name: 'Configure columns' })).toBeInTheDocument();
		expect(host.calls).toEqual([]);
		expect(host.refreshes).toEqual([]);
	});
});

describe('KanbanBoard projectParam is raw and encoded once', () => {
	it('a value with "/" is encoded once in the stream url', () => {
		setup({ projectParam: 'a/b c' });

		expect(FakeEventSource.last().url).toBe('/api/modules/task/board/events?project=a%2Fb%20c');
	});

	it('the move action receives it raw, as the page route has it', async () => {
		setup({ projectParam: 'a/b' });

		dragTo('aaa11111', 'doing');

		await waitFor(() => expect(host.calls).toHaveLength(1));
		expect(host.calls[0]!.params['projectParam']).toBe('a/b');
	});
});
