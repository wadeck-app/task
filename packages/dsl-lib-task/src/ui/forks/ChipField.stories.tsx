import type { Meta, StoryObj } from '@storybook/react';

import { ChipField } from './ChipField.js';

const meta: Meta<typeof ChipField> = {
	title: 'Task/ChipField',
	component: ChipField,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof ChipField>;

const noop = () => undefined;

const chips = [
	{ key: 'backend', content: 'backend', colorClass: 'bg-info-bg text-info', removeLabel: 'Remove backend' },
	{ key: 'bug', content: 'bug', colorClass: 'bg-danger-bg text-danger', removeLabel: 'Remove bug' },
];

const base = {
	testId: 'story-field',
	chipTestId: 'story-chip',
	chips,
	addLabel: 'Add a label',
	canAdd: true,
	canRemove: true,
	removeOff: false,
	busy: false,
	onRemove: noop,
	renderPanel: ({ close }: { close: () => void }) => (
		<button type="button" onClick={close}>
			Close the panel
		</button>
	),
};

export const Editable: Story = { args: base };

export const Busy: Story = { args: { ...base, busy: true } };

export const NoAdd: Story = { args: { ...base, canAdd: false, addUnavailableReason: 'This project is read only' } };

export const NoRemove: Story = {
	args: { ...base, canRemove: false, removeUnavailableReason: 'This project is read only' },
};

export const Empty: Story = { args: { ...base, chips: [] } };
