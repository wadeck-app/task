import type { Meta, StoryObj } from '@storybook/react';

import { BoardToolbar } from './BoardToolbar.js';

const meta: Meta<typeof BoardToolbar> = {
	title: 'Task/BoardToolbar',
	component: BoardToolbar,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof BoardToolbar>;

const noop = () => undefined;

const base = {
	tasksHref: '/tasks/p/p1',
	canConfigure: true,
	hasProject: true,
	link: 'live' as const,
	finishedFor: undefined,
	sortBusy: false,
	finishedSaving: false,
	configuring: false,
	cardsOpen: false,
	onPickFinished: noop,
	onConfigureCards: noop,
	onConfigureColumns: noop,
};

export const Live: Story = { args: base };

export const Disconnected: Story = { args: { ...base, link: 'disconnected', finishedFor: '1d' } };

export const Saving: Story = { args: { ...base, finishedFor: '7d', finishedSaving: true } };

export const ReadOnly: Story = { args: { ...base, canConfigure: false } };

export const NoProject: Story = { args: { ...base, tasksHref: null, hasProject: false, canConfigure: false } };
