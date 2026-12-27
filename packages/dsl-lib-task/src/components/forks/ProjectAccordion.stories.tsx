import type { Meta, StoryObj } from '@storybook/react';

import { ProjectAccordion } from './ProjectAccordion.js';

const meta: Meta<typeof ProjectAccordion> = {
	title: 'Task/ProjectAccordion',
	component: ProjectAccordion,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof ProjectAccordion>;

const projects = [
	{
		id: 'p-tooling',
		name: 'tooling',
		path: '/work/tooling',
		readable: true,
		treeHref: '/tasks/p/p-tooling/tree',
		open: 2,
		total: 4,
		done: 2,
		percent: 50,
		summaryText: '2 open, 2 done',
		rows: [
			{ id: 'a1b2c3d4', taskKey: 'a1b2c3d4', title: 'Fix the lexer', status: 'doing', tone: 'info' as const, depth: 0, href: '/tasks/p/p-tooling/a1b2c3d4' },
			{ id: 'e5f6a7b8', taskKey: 'e5f6a7b8', title: 'Add a test', status: 'todo', tone: 'neutral' as const, depth: 1, href: '/tasks/p/p-tooling/e5f6a7b8' },
		],
		hiddenCount: 2,
		moreText: '2 more tasks',
	},
	{
		id: 'p-docs',
		name: 'docs',
		readable: true,
		treeHref: '/tasks/p/p-docs/tree',
		open: 0,
		total: 3,
		done: 3,
		percent: 100,
		allDone: true,
		summaryText: 'All done',
		rows: [],
	},
	{
		id: 'p-empty',
		name: 'empty',
		readable: true,
		treeHref: '/tasks/p/p-empty/tree',
		empty: true,
		summaryText: 'No tasks',
		rows: [],
	},
	{
		id: 'p-broken',
		name: 'broken',
		readable: false,
		treeHref: '/tasks/p/p-broken/tree',
		problemText: 'The folder of the project is gone. Run `project paths` to move it.',
	},
];

export const Default: Story = { args: { projects } };

export const Single: Story = { args: { projects: projects.slice(0, 1) } };

export const NoProject: Story = { args: { projects: [] } };
