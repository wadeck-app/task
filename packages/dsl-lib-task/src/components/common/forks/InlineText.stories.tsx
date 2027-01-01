import type { Meta, StoryObj } from '@storybook/react';

import { InlineText } from './InlineText.js';

const meta: Meta<typeof InlineText> = {
	title: 'Task/InlineText',
	component: InlineText,
	parameters: { layout: 'padded' },
};
export default meta;
type Story = StoryObj<typeof InlineText>;

// A page action that answers after a moment, like the shell does.
const onAction = () => new Promise((resolve) => setTimeout(resolve, 400));

export const Title: Story = {
	args: { value: 'Fix the lexer on empty input', action: 'setTitle', ariaLabel: 'Title', onAction },
};

export const Multiline: Story = {
	args: {
		value:
			'The lexer returns an error token on empty input.\nIt should return end-of-file instead.\n\nSee the failing test in lexer.test.ts.\nAlso check the CRLF case.',
		action: 'setDescription',
		multiline: true,
		collapsedLines: 3,
		ariaLabel: 'Description',
		onAction,
	},
};

export const EmptyAllowed: Story = {
	args: {
		value: '',
		action: 'setDescription',
		allowEmpty: true,
		placeholder: 'Add a description',
		ariaLabel: 'Description',
		onAction,
	},
};

export const ReadOnly: Story = { args: { value: 'Locked title', action: 'setTitle', readOnly: true } };
