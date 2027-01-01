import type { Meta, StoryObj } from '@storybook/react';

import { CardList, ColumnHeader, EmptyColumn, GroupSeparator } from './BoardParts.js';
import type { BoardView } from './BoardParts.js';
import type { BoardColumnData } from '../../boardModel.js';

const meta: Meta<typeof ColumnHeader> = {
	title: 'Task/BoardParts',
	component: ColumnHeader,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof ColumnHeader>;

const column: BoardColumnData = {
	key: 'doing',
	label: 'doing',
	tone: 'info',
	statuses: [{ name: 'doing', tone: 'info' }],
	count: 2,
	cards: [
		{
			id: 'a1b2c3d4',
			taskKey: 'a1b2c3d4',
			headline: 'Fix the lexer on empty input',
			status: 'doing',
			priority: 'high',
		},
		{ id: 'e5f6a7b8', taskKey: 'e5f6a7b8', headline: 'Board column editor', status: 'doing', priority: 'medium' },
	],
};

const done: BoardColumnData = {
	key: 'done',
	label: 'done',
	tone: 'success',
	terminal: true,
	statuses: [{ name: 'done', tone: 'success', terminal: true }],
	count: 12,
	hiddenCount: 9,
	cards: [],
};

const noop = () => undefined;

const view: BoardView = {
	columns: [column],
	readOnly: false,
	busy: new Set<string>(),
	overStatus: null,
	dragging: null,
	startDrag: noop,
	endDrag: noop,
	zone: () => ({ onDragOver: noop, onDragLeave: noop, onDrop: noop }),
	move: noop,
};

export const Header: Story = { args: { column } };

export const TerminalHeaderWithHidden: Story = { args: { column: done } };

export const HeaderWithControl: Story = { args: { column, control: <button type="button">Sort</button> } };

export const Empty: Story = { render: () => <EmptyColumn /> };

export const Separator: Story = { render: () => <GroupSeparator group="high" count={2} tone="danger" /> };

export const Cards: Story = { render: () => <CardList column={column} view={view} /> };
