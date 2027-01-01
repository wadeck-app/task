import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubFetch } from '../../../testing/testHelpers.js';
import { resetReported } from '../../../shared/reportOnce.js';
import { configureTaskUi, resetTaskUiConfig } from '../../../runtime-config.js';
import { TaskPicker } from './TaskPicker.js';

// The page-run path: the picker is given the `searchTasks` runner of the view's `$queries` and never touches the network itself.
const ROWS = [
	{ id: 'aaaa1111', taskKey: 'aaaa1111', headline: 'Fix login loop', status: 'todo', statusText: 'todo', tone: 'neutral' },
	{ id: 'bbbb2222', taskKey: 'bbbb2222', headline: 'Write docs', status: 'done', statusText: 'done', tone: 'success' },
];

beforeEach(() => configureTaskUi({}));
afterEach(() => {
	resetTaskUiConfig();
	resetReported();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function setup(search: (payload?: unknown) => Promise<unknown>, props: Partial<React.ComponentProps<typeof TaskPicker>> = {}) {
	const fetchStub = stubFetch(() => jsonResponse([]));
	render(
		<TaskPicker action="setParent" projectParam="p1" ariaLabel="Parent task" onAction={vi.fn()} search={search} debounceMs={20} {...props} />
	);
	return { fetchStub, input: screen.getByRole('combobox', { name: 'Parent task' }) };
}

describe('TaskPicker with a query runner', () => {
	it('reads through the runner on focus with the project, the limit and the exclusions, and makes no request itself', async () => {
		const search = vi.fn().mockResolvedValue(ROWS);
		const { fetchStub, input } = setup(search, { excludeIds: ['bbbb2222'], excludeDescendantsOf: 't1' });

		await userEvent.setup().click(input);

		expect(await screen.findAllByRole('option')).toHaveLength(1);
		expect(screen.getByText('Fix login loop')).toBeInTheDocument();
		expect(search).toHaveBeenCalledTimes(1);
		expect(search).toHaveBeenCalledWith({
			text: '',
			limit: '8',
			projectRef: 'p1',
			exclude: 'bbbb2222',
			descendantsOf: 't1',
		});
		expect(fetchStub.calls).toHaveLength(0);
	});

	it('waits for the debounce while typing: one read for the typed text, none per keystroke', async () => {
		const search = vi.fn().mockResolvedValue(ROWS);
		const { input } = setup(search);
		const user = userEvent.setup();
		await user.click(input);
		await screen.findAllByRole('option');
		search.mockClear();

		// Fake time: with a real clock, a loaded machine types slower than the debounce and each keystroke reads.
		vi.useFakeTimers();
		for (const text of ['f', 'fi', 'fix']) {
			fireEvent.change(input, { target: { value: text } });
			await act(() => vi.advanceTimersByTimeAsync(19));
		}
		expect(search).not.toHaveBeenCalled();
		await act(() => vi.advanceTimersByTimeAsync(1));
		expect(search.mock.calls.map(call => (call[0] as { text: string }).text)).toEqual(['fix']);
		vi.useRealTimers();
	});

	it('shows the failure of the runner as an alert and lists nothing', async () => {
		const search = vi.fn().mockRejectedValue(new Error('unknown project p9'));
		const { input } = setup(search);

		await userEvent.setup().click(input);

		expect(await screen.findByRole('alert')).toHaveTextContent('unknown project p9');
		expect(screen.queryAllByRole('option')).toHaveLength(0);
	});

	it('shows an answer that is not a list as an alert with the fix', async () => {
		const search = vi.fn().mockResolvedValue({ nope: true });
		const { input } = setup(search);

		await userEvent.setup().click(input);

		expect(await screen.findByRole('alert')).toHaveTextContent('The task search answered something unexpected');
	});
});
