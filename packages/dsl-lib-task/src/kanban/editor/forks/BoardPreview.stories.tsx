import type { Meta, StoryObj } from '@storybook/react';

import { BoardPreview } from './BoardPreview.js';
import type { BoardStatusData } from '../../boardModel.js';

const meta: Meta<typeof BoardPreview> = {
	title: 'Task/BoardPreview',
	component: BoardPreview,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof BoardPreview>;

const byName = new Map<string, BoardStatusData>([
	['todo', { name: 'todo', tone: 'neutral' }],
	['doing', { name: 'doing', tone: 'info' }],
	['review', { name: 'review', tone: 'purple' }],
	['done', { name: 'done', tone: 'success', terminal: true }],
	['wontfix', { name: 'wontfix', tone: 'danger', terminal: true }],
]);

export const Default: Story = {
	args: {
		draft: [
			{ id: 1, name: 'todo', statuses: ['todo'] },
			{ id: 2, name: 'in progress', statuses: ['doing', 'review'], sort: 'priority' },
			{ id: 3, name: 'finished', statuses: ['done'], sort: 'newest' },
		],
		hidden: ['wontfix'],
		byName,
	},
};

export const NothingHidden: Story = {
	args: { draft: [{ id: 1, name: 'todo', statuses: ['todo', 'doing'] }], hidden: [], byName },
};

export const NoColumn: Story = { args: { draft: [], hidden: ['todo', 'doing'], byName } };
