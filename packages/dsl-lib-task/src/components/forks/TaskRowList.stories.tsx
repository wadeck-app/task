import type { Meta, StoryObj } from '@storybook/react';

import { TaskRowList } from './TaskRowList.js';

const meta: Meta<typeof TaskRowList> = {
	title: 'Task/TaskRowList',
	component: TaskRowList,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof TaskRowList>;

// A page action that answers after a moment, like the shell does.
const onAction = () => new Promise((resolve) => setTimeout(resolve, 400));

const rows = [
	{ id: 'a1b2c3d4', taskKey: 'a1b2c3d4', title: 'Fix the lexer on empty input', status: 'doing', tone: 'info' as const, href: '/tasks/p/p1/a1b2c3d4', meta: 'blocks' },
	{ id: 'e5f6a7b8', taskKey: 'e5f6a7b8', title: 'Document the CLI flags', status: 'todo', tone: 'neutral' as const, href: '/tasks/p/p1/e5f6a7b8' },
	{ id: 'c9d0e1f2', taskKey: 'c9d0e1f2', title: 'Ship the updater', status: 'done', tone: 'success' as const, href: '/tasks/p/p1/c9d0e1f2' },
];

export const List: Story = { args: { rows, appearance: 'list' } };

export const Table: Story = { args: { rows, appearance: 'table', density: 'compact' } };

export const Cards: Story = { args: { rows, appearance: 'cards', showId: false } };

export const Removable: Story = {
	args: {
		rows: rows.map((row) => ({ ...row, removeParams: { id: row.id } })),
		removeAction: 'removeLink',
		removeLabel: 'Remove link',
		onAction,
	},
};

export const Capped: Story = { args: { rows, maxRows: 2 } };

export const Empty: Story = { args: { rows: [], emptyText: 'No linked task' } };
