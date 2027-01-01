import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubFetch } from '../../../testing/testHelpers.js';
import { resetReported } from '../../../shared/reportOnce.js';
import { configureTaskUi, resetTaskUiConfig } from '../../../runtime-config.js';
import { LabelCombobox } from './LabelCombobox.js';

// The page-run path: the combobox is given the `listLabels` runner of the view's `$queries` and never touches the network itself.
const COUNTS = [
	{ label: 'billing', count: 7 },
	{ label: 'bug', count: 12 },
];

beforeEach(() => configureTaskUi({}));
afterEach(() => {
	resetTaskUiConfig();
	resetReported();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function setup(listLabels: (payload?: unknown) => Promise<unknown>, props: Partial<React.ComponentProps<typeof LabelCombobox>> = {}) {
	const fetchStub = stubFetch(() => jsonResponse([]));
	render(
		<LabelCombobox
			labels={['ui']}
			addAction="addLabel"
			params={{ id: 't1' }}
			projectParam="p1"
			onAction={vi.fn()}
			listLabels={listLabels}
			{...props}
		/>
	);
	return fetchStub;
}

describe('LabelCombobox with a query runner', () => {
	it('asks the runner for the project labels when the popover opens, and makes no request itself', async () => {
		const listLabels = vi.fn().mockResolvedValue(COUNTS);
		const fetchStub = setup(listLabels);
		expect(listLabels).not.toHaveBeenCalled();

		await userEvent.setup().click(screen.getByRole('button', { name: 'Add label' }));

		expect(await screen.findByText('billing')).toBeInTheDocument();
		expect(screen.getByText('bug')).toBeInTheDocument();
		expect(listLabels).toHaveBeenCalledTimes(1);
		expect(listLabels).toHaveBeenCalledWith({ projectRef: 'p1' });
		expect(fetchStub.calls).toHaveLength(0);
	});

	it('shows the failure of the runner as an alert', async () => {
		setup(vi.fn().mockRejectedValue(new Error('unknown project p9')));

		await userEvent.setup().click(screen.getByRole('button', { name: 'Add label' }));

		expect(await screen.findByRole('alert')).toHaveTextContent('unknown project p9');
	});

	it('shows an answer that is not a list as an alert with the fix', async () => {
		setup(vi.fn().mockResolvedValue({ nope: true }));

		await userEvent.setup().click(screen.getByRole('button', { name: 'Add label' }));

		expect(await screen.findByRole('alert')).toHaveTextContent('The label list answered something unexpected');
	});

	it('does not ask when the suggestions are given', async () => {
		const listLabels = vi.fn().mockResolvedValue(COUNTS);
		setup(listLabels, { suggestions: [{ label: 'infra', count: 2 }] });

		await userEvent.setup().click(screen.getByRole('button', { name: 'Add label' }));

		expect(await screen.findByText('infra')).toBeInTheDocument();
		expect(listLabels).not.toHaveBeenCalled();
	});
});
