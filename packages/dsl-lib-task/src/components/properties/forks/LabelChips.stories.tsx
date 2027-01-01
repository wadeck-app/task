import type { Meta, StoryObj } from '@storybook/react';

import { LabelChips } from './LabelChips.js';

const meta: Meta<typeof LabelChips> = {
	title: 'Task/LabelChips',
	component: LabelChips,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof LabelChips>;

// A page action that answers after a moment, like the shell does.
const onAction = () => new Promise((resolve) => setTimeout(resolve, 400));

export const Editable: Story = {
	args: { labels: ['backend', 'bug', 'waiting'], addAction: 'addLabel', removeAction: 'removeLabel', onAction },
};

export const Colored: Story = {
	args: {
		labels: ['backend', 'bug'],
		colors: { backend: 'info', bug: 'danger' },
		addAction: 'addLabel',
		removeAction: 'removeLabel',
		onAction,
	},
};

export const Small: Story = { args: { labels: ['backend', 'bug'], size: 'sm', readOnly: true } };

export const Empty: Story = { args: { labels: [], readOnly: true, emptyText: 'No labels' } };
