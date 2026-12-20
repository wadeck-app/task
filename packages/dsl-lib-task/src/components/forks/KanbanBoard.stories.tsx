import type { Meta, StoryObj } from '@storybook/react';

import { KanbanBoard } from './KanbanBoard.js';
import type { BoardColumnData } from './KanbanBoard.js';

const meta: Meta<typeof KanbanBoard> = {
	title: 'Task/KanbanBoard',
	component: KanbanBoard,
	parameters: { layout: 'fullscreen' },
};
export default meta;
type Story = StoryObj<typeof KanbanBoard>;

const columns: BoardColumnData[] = [
	{
		key: 'todo',
		label: 'todo',
		statuses: [{ name: 'todo', tone: 'neutral', count: 2 }],
		count: 2,
		cards: [
			{ id: 'a1b2c3d4', headline: 'Fix the lexer on empty input', status: 'todo', priority: 'high', assignee: 'alice' },
			{ id: 'e5f6a7b8', headline: 'Document the CLI flags', status: 'todo', priority: 'low', labels: ['docs'] },
		],
	},
	{
		key: 'doing',
		label: 'doing',
		tone: 'info',
		statuses: [{ name: 'doing', tone: 'info', count: 1 }],
		count: 1,
		cards: [{ id: 'c9d0e1f2', headline: 'Board column editor', status: 'doing', priority: 'medium', assignee: 'bob' }],
	},
	{
		key: 'done',
		label: 'done',
		tone: 'success',
		terminal: true,
		statuses: [{ name: 'done', tone: 'success', terminal: true, outcome: 'positive', count: 1 }],
		count: 1,
		cards: [{ id: '0a1b2c3d', headline: 'Ship the updater', status: 'done', priority: 'medium' }],
	},
];

// A page action that answers after a moment, like the shell does.
const onAction = () => new Promise((resolve) => setTimeout(resolve, 400));

export const Default: Story = { args: { columns, projectParam: 'tooling', moveAction: 'moveTask', onAction } };

export const ReadOnly: Story = { args: { columns, projectParam: 'tooling', readOnly: true } };

export const Empty: Story = { args: { columns: [], projectParam: 'tooling', emptyText: 'No tasks on this board' } };

export const WithNotes: Story = {
	args: {
		columns,
		projectParam: 'tooling',
		readOnly: true,
		hiddenNote: '2 tasks are in a status that no column shows',
		finishedNote: '5 finished tasks older than 1 day are hidden',
	},
};
