import type { Meta, StoryObj } from '@storybook/react';

import { WidthFrame } from './WidthFrame.js';

const meta: Meta<typeof WidthFrame> = {
	title: 'Task/WidthFrame',
	component: WidthFrame,
	parameters: { layout: 'fullscreen' },
};
export default meta;
type Story = StoryObj<typeof WidthFrame>;

const items = <div className="border border-dashed p-4 text-sm">Page content</div>;

export const Left: Story = { args: { width: 'left', items } };

export const Reading: Story = { args: { width: 'reading', items } };

export const Centered: Story = { args: { width: 'centered', items } };

export const Wide: Story = { args: { width: 'wide', items } };

export const Full: Story = { args: { width: 'full', expandable: true, items } };
