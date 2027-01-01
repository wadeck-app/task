import type { Meta, StoryObj } from '@storybook/react';

import { Panel } from './Panel.js';

const meta: Meta<typeof Panel> = {
	title: 'Task/Panel',
	component: Panel,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof Panel>;

const items = <p className="m-0 text-sm">Three tasks are blocked by this one.</p>;

export const Card: Story = { args: { title: 'Links', count: 3, items } };

export const Collapsible: Story = { args: { title: 'Links', count: 3, collapsible: true, defaultOpen: false, items } };

export const Plain: Story = { args: { title: 'Details', appearance: 'plain', items } };

export const Strip: Story = { args: { title: 'Details', appearance: 'strip', items } };

export const WithActions: Story = {
	args: { title: 'Sub-tasks', count: 2, actions: <button type="button">Add</button>, items },
};
