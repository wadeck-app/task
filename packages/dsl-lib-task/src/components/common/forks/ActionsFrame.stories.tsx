import type { Meta, StoryObj } from '@storybook/react';

import { ActionsFrame } from './ActionsFrame.js';
import { ControlButton } from './ControlButton.js';

const meta: Meta<typeof ActionsFrame> = {
	title: 'Task/ActionsFrame',
	component: ActionsFrame,
	parameters: { layout: 'fullscreen' },
};
export default meta;
type Story = StoryObj<typeof ActionsFrame>;

export const Default: Story = {
	args: {
		width: 'wide',
		titleItems: <h1 className="text-xl font-semibold">Task title</h1>,
		headerItems: <span className="text-sm">TASK-1 opened yesterday</span>,
		actionItems: <ControlButton label="Delete" icon="trash" variant="danger" />,
		items: <div className="border border-dashed p-4 text-sm">Page content</div>,
	},
};
