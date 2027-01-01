// The installed shell's `$refresh` resolves at once; the reloaded `board` source arrives later as new props.
import { act, screen, waitFor, within } from '@testing-library/react';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { groupedColumns, groupedLayout } from '../../../kanban/boardFixtures.js';
import { createBoardHost } from '../../../testing/testBoardHost.js';
import type { BoardAnswer } from '../../../testing/testBoardHost.js';
import { BoardSettings } from './BoardSettings.js';

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function setup() {
	let finishedFor: string | undefined;
	const answer = (): BoardAnswer => ({
		columns: groupedColumns(),
		config: { isDefault: false, columns: groupedLayout().columns, ...(finishedFor === undefined ? {} : { finishedFor }) },
		allStatuses: groupedLayout().allStatuses,
		version: `v-${finishedFor ?? 'none'}`,
	});
	const host = createBoardHost({
		answer,
		deferred: true,
		respond: call => {
			finishedFor = (call.body as { finishedFor?: string } | undefined)?.finishedFor;
			return {};
		},
	});
	render(
		<host.Host first={answer()}>
			{props => <BoardSettings {...(props as unknown as React.ComponentProps<typeof BoardSettings>)} />}
		</host.Host>
	);
	return host;
}

const window_ = (): HTMLSelectElement => screen.getByRole('combobox', { name: 'Show finished tasks for' });
const columnsSave = (): HTMLElement =>
	within(screen.getByTestId('columns-editor-footer')).getByRole('button', { name: /^Sav/ });
const spinner = (): HTMLElement | null => screen.queryByRole('status', { name: 'Saving and reloading' });

describe('BoardSettings while the saved board is read again', () => {
	it('shows a spinner and keeps Save off until the reloaded source arrives, then shows the saved value', async () => {
		const host = setup();
		await userEvent.selectOptions(window_(), '1d');
		await userEvent.click(columnsSave());
		await waitFor(() => expect(host.refreshes).toHaveLength(1));

		expect(spinner()).not.toBeNull();
		expect(columnsSave()).toBeDisabled();
		expect(window_().value).toBe('1d');

		await act(() => host.arrive());

		expect(spinner()).toBeNull();
		expect(columnsSave()).toBeEnabled();
		expect(window_().value).toBe('1d');
	});

	it('says what to do when the reloaded source never arrives', async () => {
		const host = setup();
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const user = userEvent.setup({ advanceTimers: ms => vi.advanceTimersByTime(ms) });
		await user.selectOptions(window_(), '1d');
		await user.click(columnsSave());
		await waitFor(() => expect(host.refreshes).toHaveLength(1));

		await act(() => vi.advanceTimersByTimeAsync(31_000));

		expect(spinner()).toBeNull();
		expect(screen.getByText(/saved, but .*did not arrive within 30 s.*Reload the page/i)).toBeInTheDocument();
	});
});
