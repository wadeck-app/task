import type { Meta, StoryObj } from '@storybook/react';

import { Timeline } from './Timeline.js';

const meta: Meta<typeof Timeline> = {
	title: 'Task/Timeline',
	component: Timeline,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof Timeline>;

const entries = [
	{ id: 't1', kind: 'created' as const, title: 'Created', at: '2026-12-18T09:00:00Z', atText: '2026-12-18 09:00' },
	{
		id: 't2',
		kind: 'status' as const,
		title: 'todo to doing',
		detail: 'by alice',
		at: '2026-12-19T10:00:00Z',
		atText: '2026-12-19 10:00',
		tone: 'info' as const,
	},
	{ id: 't3', kind: 'link' as const, title: 'Blocked by e5f6a7b8', at: '2026-12-19T15:00:00Z', atText: '2026-12-19 15:00' },
	{ id: 't4', kind: 'note' as const, title: 'Comment added', at: '2026-12-20T08:00:00Z', atText: '2026-12-20 08:00' },
	{
		id: 't5',
		kind: 'done' as const,
		title: 'doing to done',
		at: '2026-12-20T11:00:00Z',
		atText: '2026-12-20 11:00',
		tone: 'success' as const,
	},
];

export const NewestFirst: Story = { args: { entries, order: 'newest-first' } };

export const OldestFirst: Story = { args: { entries, order: 'oldest-first', showIcons: false } };

export const GroupedByDay: Story = { args: { entries, groupByDay: true } };

export const Empty: Story = { args: { entries: [], emptyText: 'No history yet' } };
