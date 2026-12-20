import type { Meta, StoryObj } from '@storybook/react';

import { StatusBadge } from './StatusBadge.js';

const meta: Meta<typeof StatusBadge> = {
	title: 'Task/StatusBadge',
	component: StatusBadge,
	parameters: { layout: 'centered' },
};
export default meta;
type Story = StoryObj<typeof StatusBadge>;

export const Open: Story = { args: { label: 'todo', tone: 'neutral', icon: 'open' } };

export const Progress: Story = { args: { label: 'doing', tone: 'info', icon: 'progress' } };

export const Done: Story = { args: { label: 'done', tone: 'success', icon: 'done' } };

export const Blocked: Story = { args: { label: 'blocked', tone: 'danger', icon: 'blocked', size: 'md' } };

export const Dot: Story = { args: { label: 'doing', tone: 'info', appearance: 'dot' } };

export const IconOnly: Story = { args: { label: 'done', tone: 'success', icon: 'done', appearance: 'icon' } };

export const Mono: Story = { args: { label: 'in-review', tone: 'purple', mono: true, size: 'control' } };
