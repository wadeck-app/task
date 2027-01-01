import type { Meta, StoryObj } from '@storybook/react';

import { LabelCombobox } from './LabelCombobox.js';

const meta: Meta<typeof LabelCombobox> = {
	title: 'Task/LabelCombobox',
	component: LabelCombobox,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof LabelCombobox>;

// A page action that answers after a moment, like the shell does.
const onAction = () => new Promise((resolve) => setTimeout(resolve, 400));

const suggestions = [
	{ label: 'backend', count: 12 },
	{ label: 'bug', count: 8 },
	{ label: 'docs', count: 3 },
];

export const Editable: Story = {
	args: {
		labels: ['backend', 'bug'],
		suggestions,
		addAction: 'addLabel',
		removeAction: 'removeLabel',
		onAction,
	},
};

export const Colored: Story = {
	args: {
		labels: ['backend', 'bug'],
		colors: { backend: 'info', bug: 'danger' },
		suggestions,
		addAction: 'addLabel',
		removeAction: 'removeLabel',
		onAction,
	},
};

export const ReadOnly: Story = { args: { labels: ['backend', 'bug'], readOnly: true } };

export const Empty: Story = { args: { labels: [], readOnly: true, emptyText: 'No labels' } };
