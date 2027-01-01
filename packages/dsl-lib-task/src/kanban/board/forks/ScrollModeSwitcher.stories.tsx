import type { Meta, StoryObj } from '@storybook/react';

import { ScrollModeSwitcher } from './ScrollModeSwitcher.js';

// The switcher is fixed at the bottom centre of the window: fullscreen layout shows it where it lives.
const meta: Meta<typeof ScrollModeSwitcher> = {
	title: 'Task/ScrollModeSwitcher',
	component: ScrollModeSwitcher,
	parameters: { layout: 'fullscreen' },
	args: { onChange: () => undefined },
};
export default meta;
type Story = StoryObj<typeof ScrollModeSwitcher>;

export const PageScrolls: Story = { args: { mode: 'page' } };

export const ColumnsScroll: Story = { args: { mode: 'columns' } };
