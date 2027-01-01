import type { Meta, StoryObj } from '@storybook/react';

import { ColumnsEditor } from './ColumnsEditor.js';

const meta: Meta<typeof ColumnsEditor> = {
	title: 'Task/ColumnsEditor',
	component: ColumnsEditor,
	parameters: { layout: 'fullscreen' },
};
export default meta;
type Story = StoryObj<typeof ColumnsEditor>;

const noop = () => undefined;

const allStatuses = [
	{ name: 'todo', tone: 'neutral' as const, count: 5 },
	{ name: 'doing', tone: 'info' as const, count: 2 },
	{ name: 'review', tone: 'purple' as const, count: 1 },
	{ name: 'done', tone: 'success' as const, terminal: true, outcome: 'positive' as const, count: 11 },
	{ name: 'wontfix', tone: 'danger' as const, terminal: true, outcome: 'negative' as const, count: 2 },
];

const base = { busy: false, error: null, onSave: noop, onReset: noop, onCancel: noop };

export const DefaultLayout: Story = {
	args: {
		...base,
		layout: {
			isDefault: true,
			allStatuses,
			columns: allStatuses.map((status) => ({ name: status.name, statuses: [status.name] })),
		},
	},
};

export const Grouped: Story = {
	args: {
		...base,
		layout: {
			isDefault: false,
			allStatuses,
			columns: [
				{ name: 'todo', statuses: ['todo'] },
				{ name: 'in progress', statuses: ['doing', 'review'], sort: 'priority' },
				{ name: 'finished', statuses: ['done'], sort: 'newest' },
			],
			finishedFor: '7d',
		},
	},
};

export const WithError: Story = {
	args: {
		...base,
		error: 'The server refused the layout: the status "doing" is in two columns. Remove it from one of them.',
		layout: { isDefault: false, allStatuses, columns: [{ name: 'todo', statuses: ['todo', 'doing'] }] },
	},
};
