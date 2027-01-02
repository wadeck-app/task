import type { Meta, StoryObj } from '@storybook/react';

import { SidebarActions } from './SidebarActions.js';

const meta: Meta<typeof SidebarActions> = {
	title: 'Task/SidebarActions',
	component: SidebarActions,
};
export default meta;
type Story = StoryObj<typeof SidebarActions>;

export const Default: Story = { args: { items: <div className="border border-dashed p-4 text-sm">Properties</div> } };
