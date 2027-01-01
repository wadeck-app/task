import type { Meta, StoryObj } from '@storybook/react';

import { ColumnsEditorFooter } from './ColumnsEditorFooter.js';

const meta: Meta<typeof ColumnsEditorFooter> = {
	title: 'Task/ColumnsEditorFooter',
	component: ColumnsEditorFooter,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof ColumnsEditorFooter>;

const noop = () => undefined;

const base = {
	busy: false,
	isDefault: false,
	emptyCount: 0,
	onAddColumn: noop,
	onReset: noop,
	onCancel: noop,
	onSave: noop,
};

export const Default: Story = { args: base };

export const DefaultLayout: Story = { args: { ...base, isDefault: true } };

// An empty column blocks the save and the footer says why.
export const EmptyColumns: Story = { args: { ...base, emptyCount: 2 } };

export const Saving: Story = { args: { ...base, busy: true } };
