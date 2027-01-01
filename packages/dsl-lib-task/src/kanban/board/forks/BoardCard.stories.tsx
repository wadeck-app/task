import type { Meta, StoryObj } from '@storybook/react';

import { BoardCard } from './BoardCard.js';
import type { BoardView } from './BoardParts.js';
import type { BoardCardData, BoardColumnData } from '../../boardModel.js';

const meta: Meta<typeof BoardCard> = {
	title: 'Task/BoardCard',
	component: BoardCard,
	parameters: { layout: 'centered' },
};
export default meta;
type Story = StoryObj<typeof BoardCard>;

const card: BoardCardData = {
	id: 'a1b2c3d4',
	taskKey: 'a1b2c3d4',
	headline: 'Fix the lexer on empty input',
	href: '/tasks/p/p1/a1b2c3d4',
	status: 'doing',
	tone: 'info',
	priority: 'high',
	assignee: 'alice',
	labels: ['backend', 'bug'],
	createdAt: '2026-12-10T09:00:00Z',
	statusSince: '2026-12-19T10:00:00Z',
};

const columns: BoardColumnData[] = [
	{
		key: 'todo',
		label: 'todo',
		statuses: [{ name: 'todo', tone: 'neutral' }],
		count: 0,
		cards: [],
	},
	{
		key: 'doing',
		label: 'doing',
		tone: 'info',
		statuses: [{ name: 'doing', tone: 'info' }],
		count: 1,
		cards: [card],
	},
	{
		key: 'done',
		label: 'done',
		tone: 'success',
		terminal: true,
		statuses: [{ name: 'done', tone: 'success', terminal: true }],
		count: 0,
		cards: [],
	},
];

const noop = () => undefined;

// The part of the board the card needs: no drag in progress, every move is a no-op.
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

export const Default: Story = { args: { card, view } };

export const WithStatus: Story = { args: { card, view, showStatus: true } };

export const Moving: Story = { args: { card, view: { ...view, busy: new Set([card.id]) } } };

export const ReadOnly: Story = { args: { card, view: { ...view, readOnly: true } } };

export const Preview: Story = { args: { card, view, preview: true } };

export const CustomLayout: Story = {
	args: {
		card,
		view,
		layout: {
			titleLines: 3,
			fields: [
				{ field: 'id', style: '' },
				{ field: 'priority', style: 'pill' },
				{ field: 'assignee', style: 'initials' },
				{ field: 'statusSince', style: '' },
			],
		},
	},
};
