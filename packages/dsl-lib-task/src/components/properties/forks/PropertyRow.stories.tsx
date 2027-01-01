import type { Meta, StoryObj } from '@storybook/react';

import { PropertyRow } from './PropertyRow.js';

const meta: Meta<typeof PropertyRow> = {
	title: 'Task/PropertyRow',
	component: PropertyRow,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof PropertyRow>;

export const Text: Story = { args: { label: 'Status', items: <span>doing</span> } };

export const WithHint: Story = {
	args: { label: 'Priority', hint: 'From the project default', items: <span>medium</span> },
};

export const ControlAligned: Story = {
	args: { label: 'Assignee', align: 'control', items: <input aria-label="Assignee" defaultValue="alice" /> },
};
