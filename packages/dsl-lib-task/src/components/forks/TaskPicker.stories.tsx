import type { Meta, StoryObj } from '@storybook/react';

import { TaskPicker } from './TaskPicker.js';

const meta: Meta<typeof TaskPicker> = {
	title: 'Task/TaskPicker',
	component: TaskPicker,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof TaskPicker>;

// A page action that answers after a moment, like the shell does.
const onAction = () => new Promise((resolve) => setTimeout(resolve, 400));

export const Default: Story = {
	args: { action: 'setParent', projectParam: 'tooling', placeholder: 'Search a task', ariaLabel: 'Parent task', onAction },
};

export const WithChoices: Story = {
	args: {
		action: 'addLink',
		projectParam: 'tooling',
		choices: [
			{ value: 'blockedBy', label: 'Blocked by' },
			{ value: 'duplicateOf', label: 'Duplicate of' },
			{ value: 'causedBy', label: 'Caused by' },
		],
		choiceKey: 'type',
		layout: 'row',
		excludeIds: ['a1b2c3d4'],
		onAction,
	},
};

export const Clearable: Story = {
	args: { action: 'setParent', projectParam: 'tooling', clearable: true, ariaLabel: 'Parent task', onAction },
};

export const Unavailable: Story = {
	args: { action: 'setParent', projectParam: 'tooling', disabled: true, ariaLabel: 'Parent task', onAction },
};
