import type { Meta, StoryObj } from '@storybook/react';

import { BreadcrumbTrail } from './BreadcrumbTrail.js';

const meta: Meta<typeof BreadcrumbTrail> = {
	title: 'Task/BreadcrumbTrail',
	component: BreadcrumbTrail,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof BreadcrumbTrail>;

const items = [
	{ label: 'Projects', href: '/projects' },
	{ label: 'Tooling', href: '/tasks/p/tooling' },
	{ label: 'Board', href: '/tasks/p/tooling/board' },
	{ label: 'Task 42' },
];

export const Slash: Story = { args: { items, separator: 'slash' } };

export const Chevron: Story = { args: { items, separator: 'chevron' } };

export const Collapsed: Story = { args: { items, separator: 'chevron', maxItems: 3 } };

export const CurrentLabel: Story = { args: { items: items.slice(0, 3), currentLabel: 'Fix the parser' } };
