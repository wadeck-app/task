import type { Meta, StoryObj } from '@storybook/react';

import { StatusChip } from './StatusChip.js';

const meta: Meta<typeof StatusChip> = {
	title: 'Task/StatusChip',
	component: StatusChip,
	parameters: { layout: 'centered' },
};
export default meta;
type Story = StoryObj<typeof StatusChip>;

const noop = () => undefined;

const columns = [
	{ id: 1, name: 'todo', statuses: ['todo'] },
	{ id: 2, name: 'in progress', statuses: ['doing', 'review'] },
	{ id: 3, name: 'finished', statuses: ['done'] },
];

const base = {
	status: 'doing',
	column: columns[1]!,
	index: 0,
	columns,
	info: { name: 'doing', tone: 'info' as const, count: 2 },
	busy: false,
	landed: false,
	bar: null,
	onShift: noop,
	onAssign: noop,
	onDragStart: noop,
	onDragOver: noop,
	onDragEnd: noop,
};

export const Default: Story = { args: base };

export const Terminal: Story = {
	args: {
		...base,
		status: 'done',
		column: columns[2]!,
		info: { name: 'done', tone: 'success', terminal: true, outcome: 'positive', count: 11 },
	},
};

export const JustPlaced: Story = { args: { ...base, landed: true } };

export const InsertBarBefore: Story = { args: { ...base, bar: 'before' } };

export const InsertBarAfter: Story = { args: { ...base, bar: 'after' } };

export const Saving: Story = { args: { ...base, busy: true } };

export const UnknownStatus: Story = { args: { ...base, status: 'archived', info: undefined } };
