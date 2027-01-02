import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleColumns } from '../../../kanban/boardFixtures.js';
import { createBoardHost } from '../../../testing/testBoardHost.js';
import type { BoardHostOptions } from '../../../testing/testBoardHost.js';
import { KanbanBoard } from './KanbanBoard.js';

let host: ReturnType<typeof createBoardHost>;

beforeEach(() => {
	window.localStorage.clear();
	host = createBoardHost();
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function setup(extra: Record<string, unknown> = {}) {
	return render(
		<host.Host first={{ columns: sampleColumns(), version: 'v1' }} extra={{ moveAction: 'moveCard', ...extra }}>
			{props => <KanbanBoard {...(props as unknown as React.ComponentProps<typeof KanbanBoard>)} />}
		</host.Host>
	);
}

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

describe('KanbanBoard widths', () => {
	it('columns share the width and shrink to a minimum, they do not have a fixed width', () => {
		setup();

		for (const status of ['todo', 'doing', 'done']) {
			const classes = screen.getByTestId(`kanban-column-${status}`).className;
			expect(classes).toMatch(/\bflex-1\b/);
			expect(classes).toMatch(/\bmin-w-\[1[3-9]rem\]/);
			expect(classes).not.toMatch(/\bw-(60|72)\b/);
		}
	});

	it('the page scrolls: the board has no fixed height and no column scrolls on its own', () => {
		setup();

		expect(screen.getByTestId('kanban-frame').style.height).toBe('');
		for (const list of screen.getAllByTestId('kanban-column-cards')) {
			expect(list.className).not.toMatch(/overflow-y|max-h/);
		}
	});

	it('the strip scrolls sideways beyond the minimum widths and is never wider than its container', () => {
		setup();

		const strip = screen.getByTestId('kanban-strip');
		expect(strip.className).toMatch(/overflow-x-auto/);
		expect(strip.className).toMatch(/\bmin-w-0\b/);
		expect(strip.className).toMatch(/\bmax-w-full\b/);
	});

	describe('scroll hint', () => {
		function measure(scrollWidth: number, clientWidth: number): void {
			vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(scrollWidth);
			vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(clientWidth);
		}

		it('says so when the columns do not fit', () => {
			measure(1400, 900);
			setup();

			expect(screen.getByTestId('kanban-scroll-hint')).toHaveTextContent(/scroll sideways/i);
		});

		it('is absent when everything fits', () => {
			measure(900, 900);
			setup();

			expect(screen.queryByTestId('kanban-scroll-hint')).toBeNull();
		});
	});
});

describe('KanbanBoard failed move message', () => {
	/** The page action answers with an error (as the shell does). */
	function failing(respond: BoardHostOptions['respond']) {
		host = createBoardHost({ respond });
		setup();
	}

	it('a refused move runs the action with the card, the status and the body, and marks that the card went back (the page shows the reason)', async () => {
		failing(() => ({ error: 'status done needs a resolution', status: 409 }));

		dragTo('aaa11111', 'done');

		const note = await screen.findByTestId('kanban-move-failed');
		expect(note).toHaveTextContent('aaa11111');
		expect(note).toHaveTextContent('the card went back');
		expect(host.calls).toEqual([
			{
				name: 'moveCard',
				params: expect.objectContaining({ cardId: 'aaa11111', status: 'done' }),
				body: { status: 'done' },
			},
		]);
		// the short note is not an alert: the page shows the reason
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('the note is replaced when the next move starts', async () => {
		let first = true;
		failing(() => {
			if (first) {
				first = false;
				return { error: 'first problem', status: 409 };
			}
			return {};
		});

		dragTo('aaa11111', 'done');
		await screen.findByTestId('kanban-move-failed');
		dragTo('bbb22222', 'doing');

		await waitFor(() => expect(screen.queryByTestId('kanban-move-failed')).toBeNull());
	});

	it('a move the server accepted but did not apply is one alert that stays until dismissed', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		// success, but the reloaded board source still has the card in its column
		host = createBoardHost({ answer: () => ({ columns: sampleColumns(), version: 'v1' }) });
		setup();

		dragTo('aaa11111', 'done');

		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('aaa11111');
		expect(alert).toHaveTextContent('so it was put back');
		expect(host.refreshes).toContain('board');
		await vi.advanceTimersByTimeAsync(60_000);
		expect(screen.getAllByRole('alert')).toHaveLength(1);

		fireEvent.click(screen.getByRole('button', { name: 'Dismiss message' }));

		expect(screen.queryByRole('alert')).toBeNull();
		vi.useRealTimers();
	});
});
