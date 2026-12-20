import type { Meta, StoryObj } from '@storybook/react';
import { ButtonAction } from '@wadeck-app/dsl-ui';

import { InlineEditor } from './InlineEditor.js';

const meta: Meta<typeof InlineEditor> = {
	title: 'Task/InlineEditor',
	component: InlineEditor,
};
export default meta;
type Story = StoryObj<typeof InlineEditor>;

const noop = () => undefined;

const base = {
	title: 'Columns',
	testId: 'story-inline',
	busy: false,
	onClose: noop,
	footer: ({ requestClose }: { requestClose: () => void }) => (
		<>
			<ButtonAction label="Cancel" variant="secondary" size="sm" onClick={requestClose} />
			<ButtonAction label="Save" size="sm" onClick={noop} />
		</>
	),
	children: <p className="m-0 text-sm">The body of the editor.</p>,
};

export const Clean: Story = { args: { ...base, dirty: false } };

export const Busy: Story = { args: { ...base, dirty: true, busy: true } };

// Cancel with unsaved changes asks for a confirmation first.
export const Dirty: Story = { args: { ...base, dirty: true } };
