import type { Meta, StoryObj } from '@storybook/react';

import { BoardSettings } from './BoardSettings.js';

// The data is the view's `board` source: the stories give it as props. Without `columns` the component says which prop to bind.
const meta: Meta<typeof BoardSettings> = {
	title: 'Task/BoardSettings',
	component: BoardSettings,
};
export default meta;
type Story = StoryObj<typeof BoardSettings>;

const allStatuses = [
	{ name: 'todo', tone: 'neutral' as const },
	{ name: 'done', tone: 'success' as const, terminal: true },
];
const config = {
	isDefault: false,
	columns: [
		{ name: 'To do', statuses: ['todo'] },
		{ name: 'Done', statuses: ['done'] },
	],
};
const onRefresh = () => Promise.resolve();
const onAction = () => new Promise(resolve => setTimeout(resolve, 400));

export const Default: Story = {
	args: {
		projectParam: 'tooling',
		columns: [],
		config,
		allStatuses,
		version: 'v1',
		onRefresh,
		saveLayoutAction: 'saveBoardLayout',
		resetLayoutAction: 'resetBoardLayout',
		saveCardsAction: 'saveBoardCards',
		resetCardsAction: 'resetBoardCards',
		onAction,
	},
};

export const MissingData: Story = { args: { projectParam: 'tooling' } };

export const MissingProject: Story = { args: { projectParam: '' } };
