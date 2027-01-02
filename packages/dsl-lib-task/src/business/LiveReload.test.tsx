import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DISCONNECT_GRACE_MS } from '../shared/streamLink.js';
import type { ChangeStream } from '../shared/streamLink.js';
import { LiveReload, RELOAD_TIMEOUT_MS } from './LiveReload.js';
import type { LiveReloadProps } from './LiveReload.js';

const stream = (lines: string[], connected = true): ChangeStream => ({ lines, connected, generation: 1 });
const version = (v: string): string => JSON.stringify({ version: v });
const SOURCES = ['detail', 'activity'];

function setup(first: Partial<LiveReloadProps> = {}) {
	const onRefresh = vi.fn((_source: string) => Promise.resolve() as Promise<unknown>);
	const props: LiveReloadProps = { projectParam: 'p1', sources: SOURCES, onRefresh, ...first };
	const view = render(<LiveReload {...props} />);
	const update = async (next: Partial<LiveReloadProps>): Promise<void> => {
		Object.assign(props, next);
		await act(async () => view.rerender(<LiveReload {...props} />));
	};
	return { onRefresh, view, update, refreshed: () => onRefresh.mock.calls.map(call => call[0]) };
}

const advance = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe('LiveReload', () => {
	afterEach(() => vi.useRealTimers());

	it('reads the sources of the page again for the first version (the page may predate it) and for each new one only', async () => {
		const { update, refreshed, view } = setup();
		expect(refreshed()).toEqual([]);

		await update({ events: stream([version('a')]) });
		expect(refreshed()).toEqual(SOURCES);

		await update({ events: stream([version('a'), version('a')]) });
		// A reconnection starts the lines over: the same version reloads nothing.
		await update({ events: { lines: [version('a')], connected: true, generation: 2 } });
		expect(refreshed()).toEqual(SOURCES);

		await update({ events: stream([version('a'), version('b')]) });
		expect(refreshed()).toEqual([...SOURCES, ...SOURCES]);
		expect(view.container.textContent).toBe('');
	});

	it('draws and reads nothing without a project (the global list has no stream)', async () => {
		vi.useFakeTimers();
		const { refreshed, view } = setup({ projectParam: '', events: stream([version('a')]) });

		await advance(DISCONNECT_GRACE_MS * 2);

		expect(refreshed()).toEqual([]);
		expect(view.container.innerHTML).toBe('');
	});

	it('says that the page may be out of date once the stream stayed down, and stops saying it when it is back', async () => {
		vi.useFakeTimers();
		const { update } = setup({ events: stream([version('a')]) });

		await update({ events: stream([version('a')], false) });
		await advance(DISCONNECT_GRACE_MS - 1);
		expect(screen.queryByText(/may be out of date/)).toBeNull();
		await advance(1);
		expect(screen.getByText(/Live updates are off.*may be out of date/)).toBeTruthy();

		await update({ events: stream([version('a')]) });
		expect(screen.queryByText(/may be out of date/)).toBeNull();
	});

	it('says it too when the stream never connected', async () => {
		vi.useFakeTimers();
		setup();

		await advance(DISCONNECT_GRACE_MS);

		expect(screen.getByText(/Live updates are off/)).toBeTruthy();
	});

	it('says which update is needed when the stream source itself failed', () => {
		setup({ failure: { message: 'Unknown source type "sse"' } });

		expect(screen.getByText(/cannot follow changes live.*Unknown source type "sse".*app-core-cli update/)).toBeTruthy();
	});

	it('shows why the server cannot read the project', async () => {
		const { update } = setup();

		await update({ events: stream([JSON.stringify({ error: 'config.yml is broken', hint: 'Fix it.' })]) });

		expect(screen.getByText(/This page cannot follow the changes: config.yml is broken\. Fix it\..*out of date/)).toBeTruthy();
	});

	it('says that a reload failed and tries again at the next message', async () => {
		const { update, onRefresh, refreshed } = setup();
		onRefresh.mockImplementation(() => Promise.reject(new Error('boom')));

		await update({ events: stream([version('a')]) });
		expect(screen.getByText(/could not be read again.*boom.*Reload the page/)).toBeTruthy();

		onRefresh.mockImplementation(() => Promise.resolve());
		await update({ events: stream([version('a'), version('a')]) });
		expect(refreshed()).toHaveLength(4);
		expect(screen.queryByText(/could not be read again/)).toBeNull();
	});

	it('says that a reload that never answers left the page out of date', async () => {
		vi.useFakeTimers();
		const { update, onRefresh } = setup();
		onRefresh.mockImplementation(() => new Promise(() => {}));

		await update({ events: stream([version('a')]) });
		await advance(RELOAD_TIMEOUT_MS);

		expect(screen.getByText(/did not arrive within 30 s.*out of date/)).toBeTruthy();
	});

	it('says what to bind when the view gave no reload', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		render(<LiveReload projectParam="p1" sources={SOURCES} events={stream([version('a')])} />);

		expect(await screen.findByText(/`onRefresh` is not set.*\$ctx\.\$refresh/)).toBeTruthy();
	});
});
