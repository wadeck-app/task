import type { Meta, StoryObj } from '@storybook/react';

import { ControlButton } from './ControlButton.js';

const meta: Meta<typeof ControlButton> = {
	title: 'Task/ControlButton',
	component: ControlButton,
	parameters: { layout: 'centered' },
};
export default meta;
type Story = StoryObj<typeof ControlButton>;

// A page action that answers after a moment, like the shell does.
const onAction = () => new Promise((resolve) => setTimeout(resolve, 400));

export const Secondary: Story = { args: { label: 'Add sub-task', icon: 'plus', action: 'addChild', onAction } };

export const Danger: Story = {
	args: { label: 'Delete', icon: 'trash', variant: 'danger', action: 'removeTask', onAction },
};

export const WithHint: Story = {
	args: { label: 'Unlink', icon: 'unlink', hint: 'Remove the link to the parent', action: 'unlink', onAction },
};

export const Unavailable: Story = {
	args: { label: 'Add sub-task', icon: 'plus', action: 'addChild', disabled: true, onAction },
};
