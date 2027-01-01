import type { Meta, StoryObj } from '@storybook/react';

import { MetaEditor } from './MetaEditor.js';

const meta: Meta<typeof MetaEditor> = {
	title: 'Task/MetaEditor',
	component: MetaEditor,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof MetaEditor>;

// A page action that answers after a moment, like the shell does.
const onAction = () => new Promise((resolve) => setTimeout(resolve, 400));

const entries = [
	{ key: 'requester', value: 'alice' },
	{ key: 'notBefore', value: '2026-12-24T08:00:00Z' },
	{ key: 'estimate', value: '3d' },
];

export const Editable: Story = {
	args: {
		entries,
		setAction: 'setMeta',
		removeAction: 'removeMeta',
		keySuggestions: ['requester', 'notBefore', 'estimate'],
		onAction,
	},
};

export const Collapsed: Story = {
	args: { entries, collapseAfter: 1, setAction: 'setMeta', removeAction: 'removeMeta', onAction },
};

export const ReadOnly: Story = { args: { entries, readOnly: true } };

export const Empty: Story = { args: { entries: [], readOnly: true, emptyText: 'No metadata' } };
