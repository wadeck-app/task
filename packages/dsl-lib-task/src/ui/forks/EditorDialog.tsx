/**
 * @fork
 * @upstream none
 * @lacks a `data-testid` on the body and on the footer of the dialog and a column with a gap between the blocks of the body; the dsl-ui Dialog has neither (everything else, the discard guard included, is the Dialog)
 * @considered Dialog, DialogCancel, VerticalStack
 */
import React from 'react';
import { Dialog, useDialogRequestClose } from '@wadeck-app/dsl-ui';
import { GAP_BLOCKS } from './tokens.js';

/**
 * A modal dialog over the page for an editor whose draft must not be lost by a stray click: a thin adapter over the dsl-ui
 * `Dialog` (always open while mounted). With `dirty`, Escape, the backdrop and the close button ask "Discard changes?" inside
 * the dialog (Keep editing / Discard); `busy` locks every way out; below 640 px the dialog is full screen.
 */

export interface EditorDialogApi {
	/** Closes (or, with unsaved changes, asks first): what a Cancel button calls. Does nothing while `busy`. */
	requestClose: () => void;
}

export interface EditorDialogProps {
	/** The heading, and the accessible name of the dialog. */
	title: string;
	/** Prefix of the test ids of the parts the Dialog does not name: `<id>-body`, `<id>-footer`. */
	testId: string;
	/** Maximum width above 640 px. Both sizes are the widest the Dialog offers (`xl`, 56rem): it has nothing larger. */
	size?: 'md' | 'lg';
	/** There is something to lose: closing asks first. */
	dirty: boolean;
	/** A save is running: nothing closes the dialog. */
	busy: boolean;
	/** Called when the dialog really closes (nothing to lose, or Discard). */
	onClose: () => void;
	/** An error, always visible between the scrolling body and the footer. */
	alert?: string;
	/** The actions, pinned at the bottom whatever the height of the body. */
	footer: (api: EditorDialogApi) => React.ReactNode;
	children: React.ReactNode;
}

/** The footer, rendered under the Dialog so that its `requestClose` is the one of the discard guard. */
function Footer({ testId, footer }: { testId: string; footer: EditorDialogProps['footer'] }): React.ReactElement {
	const request = useDialogRequestClose();
	if (request === null) {
		throw new Error(
			'EditorDialog: the footer must be rendered inside the dsl-ui Dialog (useDialogRequestClose returned null).'
		);
	}
	return (
		<div data-testid={`${testId}-footer`} className="contents">
			{footer({ requestClose: request.requestClose })}
		</div>
	);
}

export function EditorDialog({
	title,
	testId,
	dirty,
	busy,
	onClose,
	alert,
	footer,
	children,
}: EditorDialogProps): React.ReactElement {
	return (
		<Dialog
			title={title}
			open
			onOpenChange={open => {
				if (!open) {
					onClose();
				}
			}}
			size="xl"
			phoneFullScreen
			dirty={dirty}
			dismissible={!busy}
			alert={alert}
			actions={<Footer testId={testId} footer={footer} />}
		>
			<div data-testid={`${testId}-body`} className={`flex flex-col ${GAP_BLOCKS}`}>
				{children}
			</div>
		</Dialog>
	);
}
