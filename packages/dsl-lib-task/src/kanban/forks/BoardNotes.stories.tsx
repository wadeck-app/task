import type { Meta, StoryObj } from '@storybook/react';

import { BoardNotes } from './BoardNotes.js';

const meta: Meta<typeof BoardNotes> = {
	title: 'Task/BoardNotes',
	component: BoardNotes,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof BoardNotes>;

const noop = () => undefined;

export const MoveRefused: Story = {
	args: {
		leading: [],
		moveNote: { text: 'The move was refused: the task is claimed by bob until 14:00.', short: false },
		onDismissMove: noop,
		trailing: [],
	},
};

export const ShortMoveNote: Story = {
	args: { leading: [], moveNote: { text: 'Moving...', short: true }, onDismissMove: noop, trailing: [] },
};

export const WithNotes: Story = {
	args: {
		leading: [{ key: 'link', label: 'Reconnecting', tone: 'warning' }],
		moveNote: null,
		onDismissMove: noop,
		trailing: [
			{ key: 'hidden', label: '2 tasks are in a status that no column shows', tone: 'warning' },
			{ key: 'error', label: 'The board could not be refreshed', tone: 'danger' },
		],
	},
};

// Nothing to say: the component draws nothing.
export const Nothing: Story = { args: { leading: [], moveNote: null, onDismissMove: noop, trailing: [] } };
