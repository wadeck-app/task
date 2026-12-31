/**
 * @fork
 * @upstream none
 * @lacks an editor drawn in the page (not in a modal) whose draft must not be lost: a titled frame with a pinned footer that asks Discard changes before dropping a dirty draft; dsl-ui has no such frame
 * @considered Section, Collapsible, Card, ButtonAction
 */
import React, { useCallback, useId, useState } from 'react';
import { ButtonAction, Notice, Spinner } from '@wadeck-app/dsl-ui';
import { EditorDialog } from './EditorDialog.js';
import type { EditorDialogProps } from './EditorDialog.js';
import { GAP_BLOCKS, GAP_CONTROLS } from './tokens.js';

export interface EditorFrameProps extends EditorDialogProps {
	/** Draw the editor in the page instead of a modal dialog (the settings page of the board). */
	inline?: boolean;
}

/**
 * The editor of the board in the page: the same props as `EditorDialog` (title, dirty, busy, alert, footer, `onClose`), so an
 * editor body is written once and drawn in either. `requestClose` of the footer calls `onClose` at once when nothing changed
 * and otherwise asks "Discard changes?" in the footer (Keep editing / Discard); nothing closes while `busy`. There is no
 * focus trap, scroll lock or close button: the editor is part of the page.
 */
export function InlineEditor({
	title,
	testId,
	dirty,
	busy,
	onClose,
	alert,
	footer,
	children,
}: EditorDialogProps): React.ReactElement {
	const titleId = useId();
	const [confirming, setConfirming] = useState(false);
	const requestClose = useCallback((): void => {
		if (busy) {
			return;
		}
		if (dirty) {
			setConfirming(true);
		} else {
			onClose();
		}
	}, [busy, dirty, onClose]);

	return (
		<section
			aria-labelledby={titleId}
			data-testid={testId}
			className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-surface text-content"
		>
			<h3 id={titleId} className="m-0 border-b border-border px-4 py-3 text-base font-semibold text-content">
				{title}
			</h3>
			<div data-testid={`${testId}-body`} className={`flex min-w-0 flex-col ${GAP_BLOCKS} p-4`}>
				{children}
			</div>
			{alert !== undefined && alert !== '' ? (
				<div className="border-t border-border px-4 py-2">
					<Notice variant="danger" label={alert} />
				</div>
			) : null}
			<div
				data-testid={`${testId}-footer`}
				className={`flex flex-wrap items-center ${GAP_CONTROLS} border-t border-border bg-surface px-4 py-3`}
			>
				{/* A save lasts until the reloaded data arrived: said next to the buttons that started it. */}
				{busy ? <Spinner size="sm" label="Saving and reloading" /> : null}
				{confirming ? (
					<div
						role="group"
						aria-label="Discard changes?"
						data-testid={`${testId}-discard`}
						className={`flex w-full flex-wrap items-center ${GAP_CONTROLS}`}
					>
						<span className="flex-1 text-sm font-medium text-content">Discard changes?</span>
						<ButtonAction
							label="Keep editing"
							variant="secondary"
							size="sm"
							onClick={() => setConfirming(false)}
						/>
						<ButtonAction
							label="Discard"
							variant="secondary"
							size="sm"
							onClick={() => {
								setConfirming(false);
								onClose();
							}}
						/>
					</div>
				) : (
					footer({ requestClose })
				)}
			</div>
		</section>
	);
}

/** The body of an editor in its frame: a modal dialog, or (`inline`) the page itself. */
export function EditorFrame({ inline = false, ...props }: EditorFrameProps): React.ReactElement {
	return inline ? <InlineEditor {...props} /> : <EditorDialog {...props} />;
}
