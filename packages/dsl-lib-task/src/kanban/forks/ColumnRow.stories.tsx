import type { Meta, StoryObj } from '@storybook/react';

import { ColumnRow } from './ColumnRow.js';

const meta: Meta<typeof ColumnRow> = {
	title: 'Task/ColumnRow',
	component: ColumnRow,
	parameters: { layout: 'padded' },
	// The row is a list item: give it a list.
	decorators: [
		(Story) => (
			<ul className="m-0 list-none p-0">
				<Story />
			</ul>
		),
	],
};
export default meta;
type Story = StoryObj<typeof ColumnRow>;

const noop = () => undefined;

const base = {
	index: 1,
	count: 3,
	hidden: ['wontfix'],
	busy: false,
	dropProps: {},
	highlightClass: '',
	chips: <span className="text-sm">status chips</span>,
	nameRef: noop,
	onRename: noop,
	onMove: noop,
	onRemove: noop,
	onSort: noop,
	onAddStatus: noop,
	onHandleDragStart: noop,
	onHandleDragEnd: noop,
};

export const Default: Story = { args: { ...base, column: { id: 2, name: 'in progress', statuses: ['doing', 'review'] } } };

export const Sorted: Story = {
	args: { ...base, column: { id: 2, name: 'in progress', statuses: ['doing', 'review'], sort: 'priority' } },
};

export const First: Story = {
	args: { ...base, index: 0, column: { id: 1, name: 'todo', statuses: ['todo'] } },
};

export const Empty: Story = { args: { ...base, column: { id: 3, name: 'review', statuses: [] } } };

export const Saving: Story = {
	args: { ...base, busy: true, column: { id: 2, name: 'in progress', statuses: ['doing'] } },
};
