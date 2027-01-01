import type { Meta, StoryObj } from '@storybook/react';

import { StatusSelect } from './StatusSelect.js';

const meta: Meta<typeof StatusSelect> = {
	title: 'Task/StatusSelect',
	component: StatusSelect,
	parameters: { layout: 'centered' },
};
export default meta;
type Story = StoryObj<typeof StatusSelect>;

// A page action that answers after a moment, like the shell does.
const onAction = () => new Promise((resolve) => setTimeout(resolve, 400));

const options = [
	{ value: 'todo', label: 'todo', tone: 'neutral' as const },
	{ value: 'doing', label: 'doing', tone: 'info' as const },
	{ value: 'done', label: 'done', tone: 'success' as const, terminal: true, outcome: 'positive' as const },
	{ value: 'wontfix', label: 'wontfix', tone: 'danger' as const, terminal: true, outcome: 'negative' as const },
];

export const Pill: Story = { args: { options, current: 'doing', action: 'setStatus', appearance: 'pill', onAction } };

export const Button: Story = {
	args: { options, current: 'todo', action: 'setStatus', appearance: 'button', label: 'Status', onAction },
};

export const Closed: Story = { args: { options, current: 'done', action: 'setStatus', onAction } };

export const Unavailable: Story = { args: { options, current: 'doing', action: 'setStatus', disabled: true, onAction } };
