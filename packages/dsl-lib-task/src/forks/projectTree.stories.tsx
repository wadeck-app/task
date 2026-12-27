import type { Meta, StoryObj } from '@storybook/react';

import { ProjectTreeRows } from './projectTree.js';

const meta: Meta<typeof ProjectTreeRows> = {
	title: 'Task/ProjectTreeRows',
	component: ProjectTreeRows,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof ProjectTreeRows>;

export const Default: Story = {
	args: {
		project: {
			id: 'p-tooling',
			name: 'tooling',
			readable: true,
			treeHref: '/tasks/p/p-tooling/tree',
			rows: [
				{ id: 'a1b2c3d4', taskKey: 'a1b2c3d4', title: 'Fix the lexer', status: 'doing', tone: 'info', depth: 0, href: '/tasks/p/p-tooling/a1b2c3d4' },
				{ id: 'e5f6a7b8', taskKey: 'e5f6a7b8', title: 'Add a test', status: 'todo', tone: 'neutral', depth: 1, href: '/tasks/p/p-tooling/e5f6a7b8' },
				{ id: 'c9d0e1f2', taskKey: 'c9d0e1f2', title: 'Ship the updater', status: 'done', tone: 'success', depth: 0, href: '/tasks/p/p-tooling/c9d0e1f2' },
			],
			hiddenCount: 4,
			moreText: '4 more tasks',
		},
	},
};

export const Unreadable: Story = {
	args: {
		project: {
			id: 'p-broken',
			name: 'broken',
			readable: false,
			treeHref: '/tasks/p/p-broken/tree',
			problemText: 'The folder of the project is gone. Run `project paths` to move it.',
		},
	},
};
