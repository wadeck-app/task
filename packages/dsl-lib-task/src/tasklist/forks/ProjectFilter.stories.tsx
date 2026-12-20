import type { Meta, StoryObj } from '@storybook/react';

import { ProjectFilter } from './ProjectFilter.js';

const meta: Meta<typeof ProjectFilter> = {
	title: 'Task/ProjectFilter',
	component: ProjectFilter,
	parameters: { layout: 'centered' },
};
export default meta;
type Story = StoryObj<typeof ProjectFilter>;

const options = [
	{ value: 'p-tooling', label: 'tooling', count: 12, favorite: true, priority: 'high' as const },
	{ value: 'p-docs', label: 'docs', count: 4, favorite: false, priority: 'normal' as const },
	{ value: 'p-archive', label: 'archive', count: 30, favorite: false, priority: 'low' as const },
];

const noop = () => undefined;

export const Closed: Story = { args: { options, selected: [], onChange: noop, open: false, onOpenChange: noop } };

export const Open: Story = {
	args: { options, selected: ['p-tooling'], onChange: noop, open: true, onOpenChange: noop },
};

// Past eight projects the panel gets a search box.
export const WithSearch: Story = {
	args: {
		options: Array.from({ length: 10 }, (_, index) => ({
			value: `p-${index}`,
			label: `project-${index}`,
			count: index + 1,
			favorite: index === 0,
			priority: 'normal' as const,
		})),
		selected: [],
		onChange: noop,
		open: true,
		onOpenChange: noop,
	},
};
