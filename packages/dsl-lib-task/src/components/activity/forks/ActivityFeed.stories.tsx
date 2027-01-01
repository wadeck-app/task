import type { Meta, StoryObj } from '@storybook/react';

import { ActivityFeed } from './ActivityFeed.js';

const meta: Meta<typeof ActivityFeed> = {
	title: 'Task/ActivityFeed',
	component: ActivityFeed,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof ActivityFeed>;

const rows = [
	{ at: '2026-12-20T09:30:00Z', kind: 'created', text: 'Task created', actor: 'alice', group: 'Today' },
	{
		at: '2026-12-20T10:00:00Z',
		kind: 'status',
		text: 'Status: todo to doing',
		actor: 'alice',
		group: 'Today',
		details: { old: 'todo', new: 'doing' },
	},
	{ at: '2026-12-20T10:15:00Z', kind: 'comment', text: 'Started on the parser, the lexer is done.', actor: 'bob', group: 'Today' },
	{ at: '2026-12-19T16:00:00Z', kind: 'label', text: 'Label added: backend', actor: 'bob', group: 'Yesterday' },
];

export const Default: Story = {
	args: {
		rows,
		filters: ['all', 'comments', 'history'],
		counts: { all: 4, comments: 1, history: 2 },
		now: '2026-12-20T12:00:00Z',
	},
};

export const HistoryFirst: Story = {
	args: { rows, filters: ['all', 'history'], defaultFilter: 'history', now: '2026-12-20T12:00:00Z' },
};

export const Empty: Story = { args: { rows: [], emptyText: 'No activity yet' } };
