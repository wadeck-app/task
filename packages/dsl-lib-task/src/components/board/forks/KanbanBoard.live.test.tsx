import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleColumns } from '../../../kanban/boardFixtures.js';
import { fakeBoard } from '../../../testing/testHelpers.js';
import { createBoardHost } from '../../../testing/testBoardHost.js';
import type { BoardAnswer, BoardHost } from '../../../testing/testBoardHost.js';
import { DISCONNECT_GRACE_MS } from '../../../kanban/useLiveBoard.js';
import { KanbanBoard } from './KanbanBoard.js';

function boardAt(version: string, headline: string) {
	const columns = sampleColumns();
	columns[0]!.cards[0]!.headline = headline;
	return { columns, version };
}

let host: BoardHost;
let answerNow: (() => BoardAnswer | Promise<BoardAnswer>) | undefined;

beforeEach(() => {
	answerNow = undefined;
	host = createBoardHost({ answer: () => (answerNow ? answerNow() : boardAt('v1', 'Write the spec')) });
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

/** The board inside the fake page: a version event reloads the `board` source (`host.refreshes`), whose answer is `answerNow()`. */
function setup(extra: Record<string, unknown> = {}) {
	return render(
		<host.Host first={{ columns: sampleColumns(), version: 'v1' }} extra={{ projectParam: 'p 1' }}>
			{props => <KanbanBoard {...(props as unknown as React.ComponentProps<typeof KanbanBoard>)} {...extra} />}
		</host.Host>
	);
}

describe('KanbanBoard live', () => {
	it('says disconnected until the stream is open, then live, then disconnected again', () => {
		setup();
		expect(screen.getByTestId('kanban-live')).toHaveTextContent(/^disconnected$/i);

		act(() => fakeBoard.link('live'));
		expect(screen.getByTestId('kanban-live')).toHaveTextContent(/^live$/i);

		vi.useFakeTimers();
		act(() => fakeBoard.link('disconnected'));
		act(() => void vi.advanceTimersByTime(DISCONNECT_GRACE_MS));
		expect(screen.getByTestId('kanban-live')).toHaveTextContent(/^disconnected$/i);

		act(() => fakeBoard.link('live'));
		expect(screen.getByTestId('kanban-live')).toHaveTextContent(/^live$/i);
	});

	it('stays live through a break shorter than the grace period (the source restarted after a save)', () => {
		setup();
		act(() => fakeBoard.link('live'));
		vi.useFakeTimers();

		act(() => fakeBoard.link('disconnected'));
		act(() => void vi.advanceTimersByTime(DISCONNECT_GRACE_MS - 1));
		expect(screen.getByTestId('kanban-live')).toHaveTextContent(/^live$/i);

		// The next break gets its whole grace period again.
		act(() => fakeBoard.link('live'));
		act(() => fakeBoard.link('disconnected'));
		act(() => void vi.advanceTimersByTime(DISCONNECT_GRACE_MS - 1));
		expect(screen.getByTestId('kanban-live')).toHaveTextContent(/^live$/i);
	});

	it('never reads the board on a timer while disconnected', async () => {
		vi.useFakeTimers();
		setup();

		await act(async () => {
			await vi.advanceTimersByTimeAsync(10 * 60_000);
		});

		expect(host.refreshes).toHaveLength(0);
	});

	it('after a reconnect the lines start over, and a version that changed meanwhile is fetched', async () => {
		setup();
		act(() => fakeBoard.link('live'));
		act(() => fakeBoard.version('v1'));

		act(() => fakeBoard.startOver());
		act(() => fakeBoard.version('v2'));

		await waitFor(() => expect(host.refreshes).toEqual(['board']));
	});

	it('shows the problem and the hint the server sends, until the next version', async () => {
		setup();

		act(() => fakeBoard.version(JSON.stringify({ error: 'config.yml is invalid', hint: 'Fix line 3' })));
		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('config.yml is invalid');
		expect(alert).toHaveTextContent('Fix line 3');
		expect(host.refreshes).toHaveLength(0);

		act(() => fakeBoard.version('v1'));
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('without the events prop says which source to declare', () => {
		setup({ events: undefined });

		expect(screen.getByRole('alert')).toHaveTextContent(/events.*\$type: sse/);
		expect(screen.getByTestId('kanban-live')).toHaveTextContent(/^disconnected$/i);
	});

	it('a version event with a new value refetches once and replaces the cards', async () => {
		answerNow = () => boardAt('v2', 'Write the better spec');
		setup();
		act(() => fakeBoard.link('live'));

		act(() => fakeBoard.version('v2'));

		await waitFor(() => expect(screen.getByText('Write the better spec')).toBeInTheDocument());
		expect(host.refreshes).toEqual(['board']);
	});

	it('reads the version from a JSON event too', async () => {
		setup();

		act(() => fakeBoard.version(JSON.stringify({ version: 'v2' })));

		await waitFor(() => expect(host.refreshes).toHaveLength(1));
	});

	it('a version event with the current value does not refetch', async () => {
		setup();

		act(() => fakeBoard.version('v1'));
		await act(async () => {
			await Promise.resolve();
		});

		expect(host.refreshes).toHaveLength(0);
	});

	it('the same new version twice in a row refetches once', async () => {
		setup();

		act(() => {
			fakeBoard.version('v2');
			fakeBoard.version('v2');
		});

		await waitFor(() => expect(host.refreshes).toHaveLength(1));
		await act(async () => {
			await Promise.resolve();
		});
		expect(host.refreshes).toHaveLength(1);
	});

	it('a newer version asks for another reload while the previous one is still pending', async () => {
		answerNow = () => new Promise<BoardAnswer>(() => undefined);
		setup();

		act(() => fakeBoard.version('v2'));
		await waitFor(() => expect(host.refreshes).toHaveLength(1));
		act(() => fakeBoard.version('v3'));

		await waitFor(() => expect(host.refreshes).toHaveLength(2));
	});

	it('a failed refetch keeps the old cards and shows one actionable line', async () => {
		answerNow = () => Promise.reject(new Error('Project unreadable. Fix config.yml'));
		setup();

		act(() => fakeBoard.version('v2'));

		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('Project unreadable');
		expect(alert).toHaveTextContent('Fix config.yml');
		expect(screen.getByText('Write the spec')).toBeInTheDocument();
	});

	it('new props that are not a board are reported, the old cards stay', async () => {
		answerNow = () => ({ columns: [{ status: 'x' }] as never, version: 'v2' });
		setup();

		act(() => fakeBoard.version('v2'));

		expect(await screen.findByRole('alert')).toHaveTextContent(/columns/i);
		expect(screen.getByText('Write the spec')).toBeInTheDocument();
	});

	it('the error goes away after the next good refetch', async () => {
		let fail = true;
		answerNow = () => (fail ? Promise.reject(new Error('boom')) : boardAt('v3', 'Fresh'));
		setup();
		act(() => fakeBoard.version('v2'));
		await screen.findByRole('alert');

		fail = false;
		act(() => fakeBoard.version('v3'));

		await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
		expect(await screen.findByText('Fresh')).toBeInTheDocument();
	});

	it('does not replace the cards while one is being dragged, and applies the answer when the drag ends', async () => {
		answerNow = () => boardAt('v2', 'Renamed under your hand');
		setup();
		const card = document.querySelector('[data-card-id="aaa11111"]') as HTMLElement;
		fireEvent.dragStart(card, { dataTransfer: { setData: vi.fn(), effectAllowed: '' } });

		act(() => fakeBoard.version('v2'));
		await act(async () => {
			await new Promise(resolve => setTimeout(resolve, 20));
		});
		expect(screen.queryByText('Renamed under your hand')).toBeNull();
		expect(document.querySelector('[data-card-id="aaa11111"]')).toBe(card);

		fireEvent.dragEnd(card);

		expect(await screen.findByText('Renamed under your hand')).toBeInTheDocument();
	});
});

describe('KanbanBoard without a project', () => {
	it('says projectParam is missing', () => {
		setup({ projectParam: '' });

		expect(screen.getByText(/projectParam/)).toBeInTheDocument();
	});
});
