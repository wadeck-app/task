import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubFetch } from '../../../testing/testHelpers.js';
import { resetReported } from '../../../shared/reportOnce.js';
import { configureTaskUi, resetTaskUiConfig } from '../../../runtime-config.js';
import { TaskPicker } from './TaskPicker.js';

const ROWS = [
	{
		id: 'aaaa1111',
		taskKey: 'aaaa1111',
		headline: 'Fix login loop',
		status: 'todo',
		statusText: 'todo',
		tone: 'neutral',
	},
];
const CHOICES = [
	{ value: 'blockedBy', label: 'Blocked by' },
	{ value: 'blocks', label: 'Blocks' },
	{ value: 'duplicateOf', label: 'Duplicate of' },
];

beforeEach(() => configureTaskUi({}));
afterEach(() => {
	resetTaskUiConfig();
	resetReported();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function setup(props: Partial<React.ComponentProps<typeof TaskPicker>> = {}) {
	stubFetch(() => jsonResponse(ROWS));
	const onAction = vi.fn().mockResolvedValue(undefined);
	render(
		<TaskPicker
			action="addLink"
			params={{ id: 't1' }}
			projectParam="p1"
			choices={CHOICES}
			choiceKey="type"
			choiceLabel="Relation"
			ariaLabel="Task to link"
			onAction={onAction}
			{...props}
		/>
	);
	return onAction;
}

describe('TaskPicker row layout', () => {
	it('puts the relation select (with the icon of the chosen relation) and the search on ONE flex row', async () => {
		const user = userEvent.setup();
		setup({ layout: 'row' });

		const select = screen.getByRole('combobox', { name: 'Relation' });
		const search = screen.getByRole('combobox', { name: 'Task to link' });
		// The dsl-ui select and field wrap themselves: the shared row is the nearest wrapping flex ancestor.
		expect(select.closest('.flex-wrap')).toBe(search.closest('.flex-wrap'));
		expect(select.closest('.flex-wrap')).not.toBeNull();
		expect(screen.getByTestId('task-picker-choice-icon')).toBeInTheDocument();

		await user.selectOptions(select, 'blocks');
		expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Relation' }).value).toBe('blocks');
	});

	it('the stack layout (default) keeps the select above the search', () => {
		setup();

		const select = screen.getByRole('combobox', { name: 'Relation' });
		expect(screen.queryByTestId('task-picker-choice-icon')).toBeNull();
		expect(select.closest('.flex-wrap')).toBeNull();
	});
});
