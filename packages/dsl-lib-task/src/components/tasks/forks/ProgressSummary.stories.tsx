import type { Meta, StoryObj } from '@storybook/react';

import { ProgressSummary } from './ProgressSummary.js';

const meta: Meta<typeof ProgressSummary> = {
	title: 'Task/ProgressSummary',
	component: ProgressSummary,
	parameters: { layout: 'centered' },
};
export default meta;
type Story = StoryObj<typeof ProgressSummary>;

export const Bar: Story = { args: { done: 3, total: 8, appearance: 'bar' } };

export const Segments: Story = { args: { done: 3, total: 8, appearance: 'segments', tone: 'info' } };

export const Ring: Story = { args: { done: 5, total: 8, appearance: 'ring', tone: 'primary' } };

export const Text: Story = { args: { done: 8, total: 8, appearance: 'text', text: 'All done' } };

export const Nothing: Story = { args: { done: 0, total: 0 } };
