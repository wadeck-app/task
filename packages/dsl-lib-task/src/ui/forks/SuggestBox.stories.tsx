import type { Meta, StoryObj } from '@storybook/react';

import { SuggestBox } from './SuggestBox.js';

const meta: Meta<typeof SuggestBox> = {
	title: 'Task/SuggestBox',
	component: SuggestBox,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof SuggestBox>;

const noop = () => undefined;

const options = [
	{ key: 'backend', label: 'backend', hint: '12 tasks' },
	{ key: 'bug', label: 'bug', hint: '8 tasks' },
	{ key: 'new:bugfix', label: 'bugfix', create: true },
];

const base = {
	ariaLabel: 'Label',
	listLabel: 'Label suggestions',
	onChange: noop,
	onSubmit: noop,
	onPick: noop,
};

export const WithOptions: Story = { args: { ...base, value: 'b', options, placeholder: 'Add a label' } };

export const Loading: Story = { args: { ...base, value: 'b', options: [], loading: true } };

export const LoadProblem: Story = {
	args: { ...base, value: 'b', options: [], loadProblem: 'Cannot reach the server. Check that app-core is running.' },
};

export const Busy: Story = { args: { ...base, value: 'backend', options, busy: true } };
