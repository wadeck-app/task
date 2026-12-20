import type { Meta, StoryObj } from '@storybook/react';

import { ActionSelect } from './ActionSelect.js';

const meta: Meta<typeof ActionSelect> = {
	title: 'Task/ActionSelect',
	component: ActionSelect,
	parameters: { layout: 'centered' },
};
export default meta;
type Story = StoryObj<typeof ActionSelect>;

const options = [
	{ value: 'low', label: 'low', tone: 'neutral' as const },
	{ value: 'medium', label: 'medium', tone: 'info' as const },
	{ value: 'high', label: 'high', tone: 'danger' as const },
];

// A page action that answers after a moment, like the shell does.
const onAction = () => new Promise((resolve) => setTimeout(resolve, 400));

export const Field: Story = { args: { options, value: 'medium', action: 'setPriority', appearance: 'field', onAction } };

export const Pill: Story = { args: { options, value: 'high', action: 'setPriority', appearance: 'pill', onAction } };

export const Ghost: Story = { args: { options, value: 'low', action: 'setPriority', appearance: 'ghost', onAction } };

export const Clearable: Story = {
	args: { options, value: '', action: 'setPriority', placeholder: 'No priority', allowEmpty: true, onAction },
};
