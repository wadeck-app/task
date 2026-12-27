import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleColumns } from '../../kanban/boardFixtures.js';
import { AbExperiments } from '@wadeck-app/dsl-ui';
import { SCROLL_MODE_STORAGE_KEY } from '../../kanban/scrollMode.js';
import { FakeEventSource } from '../../testHelpers.js';
import { createBoardHost } from '../../testBoardHost.js';
import { KanbanBoard } from './KanbanBoard.js';

let host: ReturnType<typeof createBoardHost>;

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

function setup(experiments?: boolean) {
	const board = (
		<host.Host first={{ columns: sampleColumns(), version: 'v1' }} extra={{ moveAction: 'moveCard' }}>
			{props => <KanbanBoard {...(props as unknown as React.ComponentProps<typeof KanbanBoard>)} />}
		</host.Host>
	);
	return render(experiments === undefined ? board : <AbExperiments enabled={experiments}>{board}</AbExperiments>);
}

const cards = (): HTMLElement[] => screen.getAllByTestId('kanban-column-cards');
const frame = (): HTMLElement => screen.getByTestId('kanban-frame');

describe('KanbanBoard scroll modes', () => {
	it('mode B (default): no column scrolls, no fixed height, the page scrolls', () => {
		setup();

		expect(frame()).toHaveAttribute('data-scroll-mode', 'page');
		expect(frame().style.height).toBe('');
		for (const list of cards()) {
			expect(list.className).not.toMatch(/overflow-y/);
			expect(list.className).not.toMatch(/max-h/);
		}
	});

	it('mode A: the board is as tall as what is left of the viewport and each column scrolls inside', () => {
		window.localStorage.setItem(SCROLL_MODE_STORAGE_KEY, 'columns');
		vi.stubGlobal('innerHeight', 800);
		vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 200 } as DOMRect);
		setup();

		expect(frame()).toHaveAttribute('data-scroll-mode', 'columns');
		// 800 - 200 (top) - 16 (bottom gap)
		expect(frame().style.height).toBe('584px');
		for (const list of cards()) {
			expect(list.className).toMatch(/overflow-y-auto/);
			expect(list.className).toMatch(/\bflex-1\b/);
		}
	});

	it('mode A never shrinks the board under its minimum height', () => {
		window.localStorage.setItem(SCROLL_MODE_STORAGE_KEY, 'columns');
		vi.stubGlobal('innerHeight', 300);
		vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 200 } as DOMRect);
		setup();

		expect(frame().style.height).toBe('320px');
	});

	it('mode A follows the window height', () => {
		window.localStorage.setItem(SCROLL_MODE_STORAGE_KEY, 'columns');
		vi.stubGlobal('innerHeight', 800);
		vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 100 } as DOMRect);
		setup();
		expect(frame().style.height).toBe('684px');

		vi.stubGlobal('innerHeight', 600);
		fireEvent(window, new Event('resize'));

		expect(frame().style.height).toBe('484px');
	});

	it('an unknown stored mode falls back to B and says so in the console', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		window.localStorage.setItem(SCROLL_MODE_STORAGE_KEY, 'sideways');
		setup();

		expect(frame()).toHaveAttribute('data-scroll-mode', 'page');
		expect(warn).toHaveBeenCalledWith(expect.stringContaining('"sideways"'));
	});
});

describe('KanbanBoard scroll mode switcher (dev only)', () => {
	it('is large, offered when the host enables the A/B experiments, and switches the mode', () => {
		setup(true);

		const switcher = screen.getByTestId('kanban-scroll-switcher');
		expect(switcher.className).toMatch(/\bfixed\b/);
		expect(switcher.className).toMatch(/\bbottom-\d+\b/);
		expect(switcher.className).toMatch(/\bleft-1\/2\b/);
		expect(screen.getByTestId('kanban-scroll-mode-columns').className).toMatch(/\bh-12\b/);
		expect(screen.getByTestId('kanban-scroll-mode-page')).toHaveAttribute('aria-checked', 'true');

		fireEvent.click(screen.getByTestId('kanban-scroll-mode-columns'));

		expect(frame()).toHaveAttribute('data-scroll-mode', 'columns');
		expect(screen.getByTestId('kanban-scroll-mode-columns')).toHaveAttribute('aria-checked', 'true');
	});

	it('remembers the choice across mounts', () => {
		const first = setup(true);
		fireEvent.click(screen.getByTestId('kanban-scroll-mode-columns'));
		expect(window.localStorage.getItem(SCROLL_MODE_STORAGE_KEY)).toBe('columns');
		first.unmount();

		setup(true);

		expect(frame()).toHaveAttribute('data-scroll-mode', 'columns');
	});

	it('is not rendered when the host turns the experiments off (the stored mode still applies)', () => {
		window.localStorage.setItem(SCROLL_MODE_STORAGE_KEY, 'columns');
		setup(false);

		expect(screen.queryByTestId('kanban-scroll-switcher')).toBeNull();
		expect(frame()).toHaveAttribute('data-scroll-mode', 'columns');
	});

	it('is not rendered without any A/B host (a production shell)', () => {
		setup();

		expect(screen.queryByTestId('kanban-scroll-switcher')).toBeNull();
		expect(frame()).toHaveAttribute('data-scroll-mode', 'page');
	});
});
