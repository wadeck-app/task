import type { Meta, StoryObj } from '@storybook/react';

import { CommentThread } from './CommentThread.js';

const meta: Meta<typeof CommentThread> = {
	title: 'Task/CommentThread',
	component: CommentThread,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof CommentThread>;

const comments = [
	{ id: 'c1', at: '2026-12-19T10:00:00Z', text: 'Can we split this in two tasks?', author: 'alice' },
	{
		id: 'c2',
		at: '2026-12-19T11:30:00Z',
		text: 'Yes, I will open the second one.',
		author: 'bob',
		editedAt: '2026-12-19T11:45:00Z',
	},
	{ id: 'c3', at: '2026-12-20T08:00:00Z', text: 'Done, see the linked task.' },
];

// A page action that answers after a moment, like the shell does.
const onAction = () => new Promise((resolve) => setTimeout(resolve, 400));

export const Default: Story = {
	args: { comments, editAction: 'editComment', removeAction: 'removeComment', now: '2026-12-20T12:00:00Z', onAction },
};

export const NewestFirst: Story = { args: { ...Default.args, newestFirst: true } };

export const ReadOnly: Story = { args: { comments, readOnly: true, now: '2026-12-20T12:00:00Z' } };

export const Empty: Story = { args: { comments: [], emptyText: 'No comments yet' } };
