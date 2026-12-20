import type { Meta, StoryObj } from '@storybook/react';

import { FacetFilter } from './FacetFilter.js';

const meta: Meta<typeof FacetFilter> = {
	title: 'Task/FacetFilter',
	component: FacetFilter,
	parameters: { layout: 'centered' },
};
export default meta;
type Story = StoryObj<typeof FacetFilter>;

const options = [
	{ value: 'todo', label: 'todo', count: 5 },
	{ value: 'doing', label: 'doing', count: 2 },
	{ value: 'done', label: 'done', count: 11 },
];

const onChange = () => undefined;

export const NothingSelected: Story = { args: { label: 'Status', options, selected: [], onChange } };

export const Selected: Story = { args: { label: 'Status', options, selected: ['todo', 'doing'], onChange } };

export const NoOption: Story = { args: { label: 'Assignee', options: [], selected: [], onChange } };
