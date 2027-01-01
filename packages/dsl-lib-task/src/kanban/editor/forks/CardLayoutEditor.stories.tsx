import type { Meta, StoryObj } from '@storybook/react';

import { CardLayoutEditor } from './CardLayoutEditor.js';
import type { BoardColumnData } from '../../boardModel.js';

const meta: Meta<typeof CardLayoutEditor> = {
	title: 'Task/CardLayoutEditor',
	component: CardLayoutEditor,
	parameters: { layout: 'fullscreen' },
};
export default meta;
type Story = StoryObj<typeof CardLayoutEditor>;

const noop = () => undefined;

const columns: BoardColumnData[] = [
	{
		key: 'doing',
		label: 'doing',
		tone: 'info',
		statuses: [{ name: 'doing', tone: 'info' }],
		count: 1,
		cards: [
			{
				id: 'a1b2c3d4', taskKey: 'a1b2c3d4',
				headline: 'Fix the lexer on empty input',
				status: 'doing',
				priority: 'high',
				assignee: 'alice',
				createdAt: '2026-12-10T09:00:00Z',
				statusSince: '2026-12-19T10:00:00Z',
			},
		],
	},
];

const base = { columns, busy: false, error: null, onSave: noop, onReset: noop, onCancel: noop };

export const Default: Story = { args: { ...base, layout: undefined } };

export const Customized: Story = {
	args: {
		...base,
		layout: {
			titleLines: 3,
			fields: [
				{ field: 'id', style: '' },
				{ field: 'priority', style: 'dot' },
				{ field: 'assignee', style: 'initials' },
			],
		},
	},
};

export const Saving: Story = { args: { ...base, layout: undefined, busy: true } };

export const WithError: Story = {
	args: { ...base, layout: undefined, error: 'The server refused the layout: unknown field "owner". Use one of id, priority, assignee.' },
};
