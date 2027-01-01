import type { Meta, StoryObj } from '@storybook/react';

import { PropertyPopover } from './PropertyPopover.js';

const meta: Meta<typeof PropertyPopover> = {
	title: 'Task/PropertyPopover',
	component: PropertyPopover,
	parameters: { layout: 'centered' },
};
export default meta;
type Story = StoryObj<typeof PropertyPopover>;

// A page action that answers after a moment, like the shell does.
const onAction = () => new Promise((resolve) => setTimeout(resolve, 400));

const options = [
	{ value: 'low', label: 'low', hint: 'Whenever there is time', tone: 'neutral' as const },
	{ value: 'medium', label: 'medium', tone: 'info' as const },
	{ value: 'high', label: 'high', hint: 'Before the next release', tone: 'danger' as const },
];

export const Pill: Story = {
	args: { label: 'Priority', valueText: 'medium', tone: 'info', appearance: 'pill', options, value: 'medium', action: 'setPriority', onAction },
};

export const Row: Story = {
	args: { label: 'Priority', valueText: 'high', tone: 'danger', appearance: 'row', options, value: 'high', action: 'setPriority', onAction },
};

export const Empty: Story = {
	args: { label: 'Priority', empty: 'No priority', appearance: 'field', options, action: 'setPriority', onAction },
};

export const ButtonWithBody: Story = {
	args: {
		label: 'Assignee',
		appearance: 'button',
		icon: 'plus',
		actionLabel: 'Assign',
		items: <p className="m-0 p-2 text-sm">Any content can live in the popover.</p>,
	},
};

export const Unavailable: Story = {
	args: { label: 'Priority', valueText: 'medium', options, value: 'medium', action: 'setPriority', disabled: true, onAction },
};
