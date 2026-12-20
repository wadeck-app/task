import type { Meta, StoryObj } from '@storybook/react';

import { PropertyList } from './PropertyList.js';
import { PropertyRow } from './PropertyRow.js';

const meta: Meta<typeof PropertyList> = {
	title: 'Task/PropertyList',
	component: PropertyList,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof PropertyList>;

const items = (
	<>
		<PropertyRow label="Status" items={<span>doing</span>} />
		<PropertyRow label="Priority" hint="From the project default" items={<span>medium</span>} />
		<PropertyRow label="Assignee" items={<span>alice</span>} />
	</>
);

export const Comfortable: Story = { args: { density: 'comfortable', items } };

export const Compact: Story = { args: { density: 'compact', dividers: true, items } };

export const Inline: Story = { args: { labelPlacement: 'inline', labelWidth: 'wide', items } };
