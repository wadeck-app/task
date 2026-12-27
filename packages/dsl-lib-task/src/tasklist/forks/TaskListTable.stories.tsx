import type { Meta, StoryObj } from '@storybook/react';

import { TaskListHeader, TaskListRowView } from './TaskListTable.js';

const meta: Meta<typeof TaskListHeader> = {
	title: 'Task/TaskListTable',
	component: TaskListHeader,
	parameters: { layout: 'fullscreen' },
};
export default meta;
type Story = StoryObj<typeof TaskListHeader>;

const onSort = () => undefined;

export const HeaderProject: Story = { args: { scope: 'project', sort: 'updated', dir: 'desc', onSort } };

export const HeaderAllProjects: Story = { args: { scope: 'all', sort: 'project', dir: 'asc', onSort } };

const row = {
	id: 'a1b2c3d4', taskKey: 'a1b2c3d4',
	title: 'Fix the lexer on empty input',
	status: 'doing',
	tone: 'info' as const,
	priority: 'high',
	assignee: 'alice',
	created: '2026-12-10 09:00',
	createdAt: '2026-12-10T09:00:00Z',
	updated: '2026-12-20 10:00',
	updatedAt: '2026-12-20T10:00:00Z',
	href: '/tasks/p/p1/a1b2c3d4',
	projectName: 'tooling',
};

// A header and a row drawn together, as the list does.
export const Row: Story = {
	args: { scope: 'project', sort: 'id', dir: 'asc', onSort },
	render: (args) => (
		<div role="table">
			<TaskListHeader {...args} />
			<TaskListRowView row={row} scope={args.scope} nowMs={Date.parse('2026-12-20T12:00:00Z')} />
		</div>
	),
};
