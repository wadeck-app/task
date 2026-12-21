import type { Meta, StoryObj } from '@storybook/react';

import { EditorDialog } from './EditorDialog.js';

const meta: Meta<typeof EditorDialog> = {
	title: 'Task/EditorDialog',
	component: EditorDialog,
	parameters: { layout: 'fullscreen' },
};
export default meta;
type Story = StoryObj<typeof EditorDialog>;

const noop = () => undefined;

const base = {
	title: 'Configure columns',
	testId: 'story-dialog',
	busy: false,
	onClose: noop,
	footer: ({ requestClose }: { requestClose: () => void }) => (
		<>
			<button type="button" onClick={requestClose}>
				Cancel
			</button>
			<button type="button">Save</button>
		</>
	),
	children: <p className="m-0 text-sm">The body of the dialog.</p>,
};

export const Clean: Story = { args: { ...base, dirty: false } };

// Closing a dialog with unsaved changes asks for a confirmation first.
export const Dirty: Story = { args: { ...base, dirty: true } };

// Both sizes draw the widest panel the dsl-ui Dialog offers.
export const Large: Story = { args: { ...base, dirty: false, size: 'lg' } };

export const WithAlert: Story = {
	args: { ...base, dirty: true, alert: 'The server refused the change: the status todo is in two columns.' },
};
