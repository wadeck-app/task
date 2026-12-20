import type { Meta, StoryObj } from '@storybook/react';

import { BoardSettings } from './BoardSettings.js';

// The component fetches its own data: without a mounted module API the stories show the loading and failure states.
const meta: Meta<typeof BoardSettings> = {
	title: 'Task/BoardSettings',
	component: BoardSettings,
};
export default meta;
type Story = StoryObj<typeof BoardSettings>;

export const Default: Story = { args: { projectParam: 'tooling', apiBase: '/api/modules/task' } };

export const MissingProject: Story = { args: { projectParam: '' } };
