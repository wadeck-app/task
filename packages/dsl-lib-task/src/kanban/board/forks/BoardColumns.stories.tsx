import type { Meta, StoryObj } from '@storybook/react';

import { BoardColumns } from './BoardColumns.js';
import type { BoardView } from './BoardParts.js';
import type { BoardColumnData } from '../../boardModel.js';

const meta: Meta<typeof BoardColumns> = {
	title: 'Task/BoardColumns',
	component: BoardColumns,
	parameters: { layout: 'fullscreen' },
};
export default meta;
type Story = StoryObj<typeof BoardColumns>;

const columns: BoardColumnData[] = [
	{
		key: 'todo',
		label: 'todo',
		statuses: [{ name: 'todo', tone: 'neutral' }],
		count: 2,
		cards: [
			{ id: 'a1b2c3d4', taskKey: 'a1b2c3d4', headline: 'Fix the lexer on empty input', status: 'todo', priority: 'high', assignee: 'alice' },
			{ id: 'e5f6a7b8', taskKey: 'e5f6a7b8', headline: 'Document the CLI flags', status: 'todo', priority: 'low' },
		],
	},
	{
		key: 'doing',
		label: 'doing',
		tone: 'info',
		statuses: [{ name: 'doing', tone: 'info' }],
		count: 1,
		cards: [{ id: 'c9d0e1f2', taskKey: 'c9d0e1f2', headline: 'Board column editor', status: 'doing', priority: 'medium', assignee: 'bob' }],
	},
	{
		key: 'finished',
		label: 'finished',
		tone: 'success',
		terminal: true,
		statuses: [
			{ name: 'done', tone: 'success', terminal: true },
			{ name: 'wontfix', tone: 'danger', terminal: true },
		],
		count: 1,
		hiddenCount: 3,
		cards: [{ id: '0a1b2c3d', taskKey: '0a1b2c3d', headline: 'Ship the updater', status: 'done', tone: 'success' }],
	},
	{ key: 'review', label: 'review', statuses: [{ name: 'review', tone: 'purple' }], count: 0, cards: [] },
];

const noop = () => undefined;

const view: BoardView = {
	columns,
	readOnly: false,
	busy: new Set<string>(),
	overStatus: null,
	dragging: null,
	startDrag: noop,
	endDrag: noop,
	zone: () => ({ onDragOver: noop, onDragLeave: noop, onDrop: noop }),
	move: noop,
};

export const Default: Story = { args: { view, mode: 'page' } };

export const ReadOnly: Story = { args: { view: { ...view, readOnly: true }, mode: 'page' } };

// A card is being dragged: every column shows its drop areas.
export const Dragging: Story = {
	args: { view: { ...view, dragging: { id: 'a1b2c3d4', from: 'todo' }, overStatus: 'doing' }, mode: 'page' },
};

// Mode A: the board takes what is left of the window and each column scrolls on its own.
export const ColumnsScroll: Story = { args: { view, mode: 'columns' } };
