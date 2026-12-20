import type { Meta, StoryObj } from '@storybook/react';

import { Caption } from './Caption.js';

const meta: Meta<typeof Caption> = {
	title: 'Task/Caption',
	component: Caption,
	parameters: { layout: 'centered' },
};
export default meta;
type Story = StoryObj<typeof Caption>;

export const Muted: Story = { args: { text: 'Created 3 days ago by alice' } };

export const Default: Story = { args: { text: 'Created 3 days ago by alice', tone: 'default' } };

export const Mono: Story = { args: { text: 'a1b2c3d4', mono: true } };
