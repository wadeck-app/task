import type { Meta, StoryObj } from '@storybook/react';

import { TitleText } from './TitleText.js';

const meta: Meta<typeof TitleText> = {
	title: 'Task/TitleText',
	component: TitleText,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof TitleText>;

const long =
	'Make the lexer return an end-of-file token on empty input instead of an error token, and update the parser tests that relied on the old behaviour';

export const Large: Story = { args: { text: 'Fix the lexer on empty input', size: 'xl' } };

export const Clamped: Story = { args: { text: long, size: 'md', lines: 2, tooltip: true } };

export const Expandable: Story = { args: { text: long, size: 'lg', lines: 1, expandable: true } };

export const Small: Story = { args: { text: 'Fix the lexer', size: 'sm' } };
