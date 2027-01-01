import type { Meta, StoryObj } from '@storybook/react';
import type React from 'react';

import { renderCardField } from './CardFields.js';
import type { BoardCardData } from '../../boardModel.js';
import type { CardField, CardFieldLayout } from '../../cardLayout.js';

// `renderCardField` is a function, not a component: this wrapper draws the fields of one card in a row.
function CardFieldRow({
	card,
	fields,
	showStatus = false,
}: {
	card: BoardCardData;
	fields: CardFieldLayout[];
	showStatus?: boolean;
}): React.ReactElement {
	return (
		<div className="flex flex-wrap items-center gap-2">
			{fields.map((entry) => (
				<span key={entry.field}>{renderCardField(entry, card, showStatus)}</span>
			))}
		</div>
	);
}

const meta: Meta<typeof CardFieldRow> = {
	title: 'Task/CardFields',
	component: CardFieldRow,
	parameters: { layout: 'centered' },
};
export default meta;
type Story = StoryObj<typeof CardFieldRow>;

const card: BoardCardData = {
	id: 'a1b2c3d4', taskKey: 'a1b2c3d4',
	headline: 'Fix the lexer on empty input',
	status: 'doing',
	tone: 'info',
	priority: 'high',
	assignee: 'alice bob',
	createdAt: '2026-12-10T09:00:00Z',
	statusSince: '2026-12-19T10:00:00Z',
	parentId: 'p0000001',
};

const field = (name: CardField, style = ''): CardFieldLayout => ({ field: name, style });

export const Default: Story = {
	args: {
		card,
		fields: [field('id'), field('priority', 'pill'), field('assignee', 'text'), field('status', 'pill')],
	},
};

export const Compact: Story = {
	args: { card, fields: [field('priority', 'dot'), field('assignee', 'initials'), field('status', 'dot')] },
};

export const Dates: Story = {
	args: { card, fields: [field('created'), field('statusSince'), field('parent')] },
};

// The `auto` style of the status draws it only in a column that holds several statuses.
export const StatusAuto: Story = { args: { card, fields: [field('status', 'auto')], showStatus: true } };

// A card with nothing for a field draws nothing, never a placeholder.
export const MissingValues: Story = {
	args: {
		card: { id: 'e5f6a7b8', taskKey: 'e5f6a7b8', headline: 'No details' },
		fields: [field('id'), field('priority', 'pill'), field('assignee', 'text'), field('parent')],
	},
};
