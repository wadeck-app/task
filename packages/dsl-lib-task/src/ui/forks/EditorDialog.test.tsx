import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { EditorDialog } from './EditorDialog.js';

interface HarnessProps {
	dirty?: boolean;
	busy?: boolean;
	onClose?: () => void;
	alert?: string;
	size?: 'md' | 'lg';
}

/** A trigger that opens the dialog, as the board does. */
function Harness({ dirty = false, busy = false, onClose = () => undefined, alert, size }: HarnessProps) {
	const [open, setOpen] = useState(false);
	return (
		<div>
			<button type="button" onClick={() => setOpen(true)}>
				Open it
			</button>
			<p>Board behind</p>
			{open ? (
				<EditorDialog
					title="Configure things"
					testId="thing-dialog"
					dirty={dirty}
					busy={busy}
					alert={alert}
					size={size}
					onClose={() => {
						onClose();
						setOpen(false);
					}}
					footer={({ requestClose }) => (
						<>
							<button type="button" onClick={requestClose}>
								Cancel
							</button>
							<button type="button">Save</button>
						</>
					)}
				>
					<input aria-label="First field" />
					<input aria-label="Second field" />
				</EditorDialog>
			) : null}
		</div>
	);
}

async function open(user = userEvent.setup()) {
	await user.click(screen.getByRole('button', { name: 'Open it' }));
	return user;
}

/** A press that starts and ends on the backdrop. */
async function clickBackdrop(): Promise<void> {
	// Radix arms its outside-press listener on the next tick.
	await act(async () => {
		await new Promise(resolve => setTimeout(resolve, 0));
	});
	const backdrop = screen.getByTestId('dialog-backdrop');
	fireEvent.pointerDown(backdrop);
	fireEvent.click(backdrop);
}

const discardQuestion = () => screen.queryByRole('alertdialog', { name: 'Discard changes?' });

describe('EditorDialog', () => {
	it('is a modal dialog labelled by its title, drawn in a portal on the body', async () => {
		render(<Harness />);
		await open();
		const dialog = screen.getByRole('dialog', { name: 'Configure things' });
		expect(dialog).toHaveAttribute('aria-modal', 'true');
		expect(screen.getByRole('heading', { name: 'Configure things' })).toBeInTheDocument();
		expect(document.body.contains(dialog)).toBe(true);
		expect(screen.getByRole('button', { name: 'Open it', hidden: true }).parentElement?.contains(dialog)).toBe(
			false
		);
	});

	it('draws a header with a close button, a body and a footer outside the body', async () => {
		render(<Harness />);
		await open();
		const dialog = screen.getByRole('dialog');
		expect(screen.getByRole('button', { name: 'Close dialog' })).toBeInTheDocument();
		const body = screen.getByTestId('thing-dialog-body');
		const footer = screen.getByTestId('thing-dialog-footer');
		expect(dialog.contains(body)).toBe(true);
		expect(body).toContainElement(screen.getByRole('textbox', { name: 'First field' }));
		expect(footer).toContainElement(screen.getByRole('button', { name: 'Save' }));
		// The footer is not inside the scrolling body: it stays visible whatever the content height.
		expect(body.contains(footer)).toBe(false);
	});

	it('shows the alert as a strip between the body and the footer, outside the body', async () => {
		render(<Harness alert="It broke" />);
		await open();
		const alert = screen.getByRole('alert');
		expect(alert).toHaveTextContent('It broke');
		expect(screen.getByTestId('thing-dialog-body').contains(alert)).toBe(false);
		expect(screen.getByRole('dialog')).toContainElement(alert);
		expect(screen.getByTestId('thing-dialog-footer').contains(alert)).toBe(false);
	});

	it('draws no alert when there is none', async () => {
		render(<Harness />);
		await open();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('is full screen below 640 px and bounded above', async () => {
		render(<Harness />);
		await open();
		const panel = screen.getByRole('dialog');
		expect(panel.className).toMatch(/max-sm:h-full/);
		expect(panel.className).toMatch(/max-sm:max-w-none/);
		expect(panel.className).toMatch(/sm:rounded-lg/);
		expect(screen.getByTestId('dialog-backdrop').className).toMatch(/(^|\s)p-0(\s|$)/);
	});

	it('is 56rem wide whatever the size (the widest the Dialog offers)', async () => {
		const { unmount } = render(<Harness />);
		await open();
		expect(screen.getByRole('dialog').className).toMatch(/max-w-4xl/);
		unmount();
		render(<Harness size="lg" />);
		await open();
		expect(screen.getByRole('dialog').className).toMatch(/max-w-4xl/);
	});

	it('puts the focus inside the dialog and gives it back to the trigger on close', async () => {
		render(<Harness />);
		const user = userEvent.setup();
		const trigger = screen.getByRole('button', { name: 'Open it' });
		trigger.focus();
		await user.click(trigger);
		expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
		await user.keyboard('{Escape}');
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(trigger).toHaveFocus();
	});

	it('closes with Escape at once when nothing changed', async () => {
		const onClose = vi.fn();
		render(<Harness onClose={onClose} />);
		const user = await open();
		await user.keyboard('{Escape}');
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('closes by the close button, Cancel and the backdrop at once when nothing changed', async () => {
		const onClose = vi.fn();
		render(<Harness onClose={onClose} />);
		const user = await open();
		await user.click(screen.getByRole('button', { name: 'Close dialog' }));
		expect(onClose).toHaveBeenCalledTimes(1);
		await user.click(screen.getByRole('button', { name: 'Open it' }));
		await user.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(onClose).toHaveBeenCalledTimes(2);
		await user.click(screen.getByRole('button', { name: 'Open it' }));
		await clickBackdrop();
		expect(onClose).toHaveBeenCalledTimes(3);
	});

	it.each([
		['Escape', async (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
		['the close button', async () => fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }))],
		['Cancel', async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
		['the backdrop', async () => clickBackdrop()],
	])('asks "Discard changes?" instead of closing with %s when something changed', async (_name, close) => {
		const onClose = vi.fn();
		render(<Harness dirty onClose={onClose} />);
		const user = await open();
		await close(user);
		expect(onClose).not.toHaveBeenCalled();
		expect(discardQuestion()).toHaveTextContent('Discard changes?');
		expect(screen.getByRole('button', { name: 'Keep editing' })).toHaveFocus();
		// Still open, still editable.
		expect(screen.getByRole('dialog')).toBeInTheDocument();
		expect(screen.getByRole('textbox', { name: 'First field' })).toBeInTheDocument();
	});

	it('Keep editing puts the question away and the focus back in the dialog; Discard closes', async () => {
		const onClose = vi.fn();
		render(<Harness dirty onClose={onClose} />);
		const user = await open();
		await user.keyboard('{Escape}');
		await user.click(screen.getByRole('button', { name: 'Keep editing' }));
		expect(discardQuestion()).toBeNull();
		expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
		expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
		// Esc on the question itself means keep editing.
		await user.keyboard('{Escape}');
		expect(discardQuestion()).toBeInTheDocument();
		await user.keyboard('{Escape}');
		expect(discardQuestion()).toBeNull();
		expect(onClose).not.toHaveBeenCalled();
		await user.keyboard('{Escape}');
		await user.click(screen.getByRole('button', { name: 'Discard' }));
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('ignores every way out while busy, the footer Cancel included', async () => {
		const onClose = vi.fn();
		render(<Harness busy dirty onClose={onClose} />);
		const user = await open();
		await user.keyboard('{Escape}');
		await clickBackdrop();
		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(onClose).not.toHaveBeenCalled();
		expect(discardQuestion()).toBeNull();
		expect(screen.getByRole('button', { name: 'Close dialog' })).toBeDisabled();
	});

	it('does not close when a click that began inside ends on the backdrop (text selection)', async () => {
		const onClose = vi.fn();
		render(<Harness onClose={onClose} />);
		await open();
		fireEvent.pointerDown(screen.getByRole('textbox', { name: 'First field' }));
		fireEvent.click(screen.getByTestId('dialog-backdrop'));
		expect(onClose).not.toHaveBeenCalled();
	});

	it('a click inside the panel does not close it', async () => {
		const onClose = vi.fn();
		render(<Harness onClose={onClose} />);
		const user = await open();
		await user.click(screen.getByRole('textbox', { name: 'First field' }));
		expect(onClose).not.toHaveBeenCalled();
	});

	it('keeps the focus inside the dialog on Tab and Shift+Tab', async () => {
		render(<Harness />);
		const user = await open();
		const dialog = screen.getByRole('dialog');
		for (let step = 0; step < 8; step += 1) {
			await user.tab();
			expect(dialog).toContainElement(document.activeElement as HTMLElement);
		}
		for (let step = 0; step < 8; step += 1) {
			await user.tab({ shift: true });
			expect(dialog).toContainElement(document.activeElement as HTMLElement);
		}
	});

	// Radix (react-remove-scroll) marks the body with data-scroll-locked while a modal is open.
	it('locks the scroll of the page while open and releases it on close', async () => {
		render(<Harness />);
		const user = await open();
		expect(document.body).toHaveAttribute('data-scroll-locked');
		await user.keyboard('{Escape}');
		expect(document.body).not.toHaveAttribute('data-scroll-locked');
	});

	it('releases the scroll of the page when unmounted while open', async () => {
		const { unmount } = render(<Harness />);
		await open();
		expect(document.body).toHaveAttribute('data-scroll-locked');
		unmount();
		expect(document.body).not.toHaveAttribute('data-scroll-locked');
		expect(document.querySelector('[role="dialog"]')).toBeNull();
	});
});
