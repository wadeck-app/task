import type { Meta, StoryObj } from '@storybook/react';

import { CommentComposer } from './CommentComposer.js';

const meta: Meta<typeof CommentComposer> = {
	title: 'Task/CommentComposer',
	component: CommentComposer,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof CommentComposer>;

// A page action that answers after a moment, like the shell does.
const onAction = () => new Promise((resolve) => setTimeout(resolve, 400));

export const Default: Story = { args: { action: 'addComment', onAction } };

export const CustomTexts: Story = {
	args: {
		action: 'addComment',
		placeholder: 'Write a reply...',
		buttonLabel: 'Reply',
		maxLength: 500,
		author: 'alice',
		onAction,
	},
};

// No page handler: the control tells why it cannot run.
export const NoHandler: Story = { args: { action: 'addComment' } };
