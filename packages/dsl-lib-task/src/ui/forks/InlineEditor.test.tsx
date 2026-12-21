import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ButtonAction } from '@wadeck-app/dsl-ui';
import { EditorFrame, InlineEditor } from './InlineEditor.js';

function setup(props: { dirty?: boolean; busy?: boolean; onClose?: () => void; alert?: string } = {}) {
	const onClose = props.onClose ?? vi.fn();
	render(
		<InlineEditor
			title="Columns"
			testId="inline"
			dirty={props.dirty ?? false}
			busy={props.busy ?? false}
			onClose={onClose}
			alert={props.alert}
			footer={({ requestClose }) => (
				<ButtonAction label="Cancel" variant="secondary" size="sm" onClick={requestClose} />
			)}
		>
			<p>Body</p>
		</InlineEditor>
	);
	return onClose;
}

describe('InlineEditor', () => {
	it('is a titled region in the page: no dialog, no scroll lock', () => {
		setup();
		expect(screen.getByRole('region', { name: 'Columns' })).toBe(screen.getByTestId('inline'));
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.getByTestId('inline-body')).toHaveTextContent('Body');
		expect(document.body.style.overflow).toBe('');
	});

	it('closes at once when nothing changed', async () => {
		const onClose = setup();
		await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it('asks first when dirty: Keep editing keeps, Discard closes', async () => {
		const user = userEvent.setup();
		const onClose = setup({ dirty: true });
		await user.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(onClose).not.toHaveBeenCalled();
		expect(screen.getByTestId('inline-discard')).toHaveTextContent('Discard changes?');
		await user.click(screen.getByRole('button', { name: 'Keep editing' }));
		expect(screen.queryByTestId('inline-discard')).toBeNull();
		await user.click(screen.getByRole('button', { name: 'Cancel' }));
		await user.click(screen.getByRole('button', { name: 'Discard' }));
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it('does nothing while busy', async () => {
		const onClose = setup({ dirty: true, busy: true });
		await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(onClose).not.toHaveBeenCalled();
		expect(screen.queryByTestId('inline-discard')).toBeNull();
	});

	it('shows the alert between the body and the footer', () => {
		setup({ alert: 'Refused' });
		expect(screen.getByText('Refused')).toBeInTheDocument();
	});
});

describe('EditorFrame', () => {
	it('draws a dialog by default and the page region with inline', () => {
		const props = {
			title: 'T',
			testId: 'frame',
			dirty: false,
			busy: false,
			onClose: () => undefined,
			footer: () => null,
		};
		const { rerender } = render(<EditorFrame {...props}>x</EditorFrame>);
		expect(screen.getByRole('dialog')).toBeInTheDocument();
		rerender(
			<EditorFrame {...props} inline>
				x
			</EditorFrame>
		);
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.getByRole('region', { name: 'T' })).toBeInTheDocument();
	});
});
