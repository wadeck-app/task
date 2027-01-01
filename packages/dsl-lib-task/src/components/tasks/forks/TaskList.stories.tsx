import type { Meta, StoryObj } from '@storybook/react';

import { TaskList } from './TaskList.js';
import type { TaskListRow } from './TaskList.js';

const meta: Meta<typeof TaskList> = {
	title: 'Task/TaskList',
	component: TaskList,
	parameters: { layout: 'fullscreen' },
};
export default meta;
type Story = StoryObj<typeof TaskList>;

const rows: TaskListRow[] = [
	{
		id: 'a1b2c3d4',
		taskKey: 'a1b2c3d4',
		title: 'Fix the lexer on empty input',
		status: 'doing',
		tone: 'info',
		priority: 'high',
		assignee: 'alice',
		created: '2026-12-10 09:00',
		createdAt: '2026-12-10T09:00:00Z',
		updated: '2026-12-20 10:00',
		updatedAt: '2026-12-20T10:00:00Z',
		href: '/tasks/p/p1/a1b2c3d4',
	},
	{
		id: 'e5f6a7b8',
		taskKey: 'e5f6a7b8',
		title: 'Document the CLI flags',
		status: 'todo',
		tone: 'neutral',
		priority: 'low',
		created: '2026-12-12 14:30',
		createdAt: '2026-12-12T14:30:00Z',
		updated: '2026-12-12 14:30',
		updatedAt: '2026-12-12T14:30:00Z',
		href: '/tasks/p/p1/e5f6a7b8',
	},
	{
		id: 'c9d0e1f2',
		taskKey: 'c9d0e1f2',
		title: 'Ship the updater',
		status: 'done',
		tone: 'success',
		priority: 'medium',
		assignee: 'bob',
		created: '2026-12-01 08:00',
		createdAt: '2026-12-01T08:00:00Z',
		updated: '2026-12-18 17:00',
		updatedAt: '2026-12-18T17:00:00Z',
		href: '/tasks/p/p1/c9d0e1f2',
	},
];

export const Project: Story = {
	args: {
		rows,
		scope: 'project',
		storageKey: 'story-task-list-project',
		priorityOrder: ['high', 'medium', 'low'],
		now: '2026-12-20T12:00:00Z',
	},
};

export const AllProjects: Story = {
	args: {
		rows: rows.map((row, index) => ({
			...row,
			projectId: index === 0 ? 'p-tooling' : 'p-docs',
			projectName: index === 0 ? 'tooling' : 'docs',
			projectFavorite: index === 0,
		})),
		projects: [
			{ id: 'p-tooling', name: 'tooling', favorite: true, priority: 'high', count: 1 },
			{ id: 'p-docs', name: 'docs', priority: 'normal', count: 2 },
		],
		scope: 'all',
		storageKey: 'story-task-list-all',
		now: '2026-12-20T12:00:00Z',
	},
};

export const Empty: Story = {
	args: { rows: [], storageKey: 'story-task-list-empty', emptyMessage: 'No task matches' },
};
