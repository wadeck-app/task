import type { Meta, StoryObj } from '@storybook/react';

import { TaskChecklist } from './TaskChecklist.js';

const meta: Meta<typeof TaskChecklist> = {
	title: 'Task/TaskChecklist',
	component: TaskChecklist,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof TaskChecklist>;

// A page action that answers after a moment, like the shell does.
const onAction = () => new Promise((resolve) => setTimeout(resolve, 400));

const rows = [
	{ id: 'a1b2c3d4', taskKey: 'a1b2c3d4', title: 'Write the lexer', status: 'done', tone: 'success' as const, terminal: true, href: '/tasks/p/p1/a1b2c3d4' },
	{ id: 'e5f6a7b8', taskKey: 'e5f6a7b8', title: 'Write the parser', status: 'doing', tone: 'info' as const, terminal: false, href: '/tasks/p/p1/e5f6a7b8' },
	{ id: 'c9d0e1f2', taskKey: 'c9d0e1f2', title: 'Write the printer', status: 'todo', tone: 'neutral' as const, terminal: false },
];

const actions = {
	doneAction: 'setStatus',
	reopenAction: 'setStatus',
	terminalStatus: 'done',
	reopenStatus: 'todo',
	addAction: 'addChild',
	detachAction: 'detachChild',
	parentId: 'p0000001',
	onAction,
};

export const Ring: Story = { args: { rows, progress: 'ring', ...actions } };

export const Bar: Story = { args: { rows, progress: 'bar', ...actions } };

export const NoProgress: Story = { args: { rows, progress: 'none', ...actions } };

export const ReadOnly: Story = { args: { rows, progress: 'bar' } };

export const Empty: Story = { args: { rows: [], emptyText: 'No sub-tasks', ...actions } };
