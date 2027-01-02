/**
 * @fork
 * @upstream none
 * @lacks a text of one task edited in place: a click opens the field, Enter saves through a page action, Escape cancels; FieldText is always an input
 * @considered FieldText, FieldTextarea, Text, IconButton, ButtonAction, TextButton
 */
import { Check, Loader2, X } from 'lucide-react';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ButtonAction, FieldText, FieldTextarea, IconButton, TextButton } from '@wadeck-app/dsl-ui';
import { useAction } from '../../../actions/useAction.js';
import { useFollowedDraft } from '../../../ui/useFollowedDraft.js';
import type { ActionHandler } from '../../../actions/useAction.js';
import { GAP_CONTROLS, ICON_SIZE } from '../../../ui/forks/tokens.js';

// A line of the page holds roughly this many characters (the same estimate as TitleText).
const CHARS_PER_LINE = 70;
// The editor grows with its text up to this many lines or 60% of the window, then scrolls inside.
const MAX_LINES = 24;
const LINE_PX = 24;

/** Lines a text needs once wrapped (an estimate, until the browser has measured it). */
function estimateRows(text: string): number {
	const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / CHARS_PER_LINE)), 0);
	return Math.min(MAX_LINES, Math.max(2, lines));
}

export interface InlineTextProps {
	/** The current text. The page gives the new one after the action ran and the sources reloaded. */
	value: string;
	/** Name of the `$actions` entry run when the text is saved. */
	action: string;
	/** Name of the key that carries the text in the JSON body of the action. */
	valueParam?: string;
	/**
	 * The `{placeholders}` of the action url (`id`, `projectParam`...).
	 * @resolveDeep
	 */
	params?: Record<string, unknown>;
	/** Several lines: Enter adds a line, Ctrl+Enter saves. Otherwise Enter saves. */
	multiline?: boolean;
	/** Shown when the text is empty. */
	placeholder?: string;
	/** Longest text accepted; the counter shows while editing. */
	maxLength?: number;
	/** Allows saving an empty text. */
	allowEmpty?: boolean;
	/** Draws the text only. */
	readOnly?: boolean;
	/** The accessible name of the field (`Title`, `Description`). */
	ariaLabel?: string;
	/** Shows at most this many lines of a long text, with a Show more / Show less button (a prompt of 700 characters). 0 = all. */
	collapsedLines?: number;
	/** Classes of the text, shared by the display and the editor so the page does not jump (`text-xl font-semibold`). */
	textClass?: string;
	/**
	 * Runs an action of the page's `$actions`. Defaults to the page's `ctx.onAction`.
	 * @ctxDefault
	 */
	onAction?: ActionHandler;
	/**
	 * Actions currently running, by name. Defaults to the page's `$ctx.$actionPending`.
	 * @ctxDefault $actionPending
	 */
	actionPending?: Record<string, boolean>;
}

/**
 * A text (title, description) that becomes an editable field on click and is saved with the Enter key, with no
 * Save button. Escape cancels. The text is sent in the JSON body of the action.
 *
 * IN SCOPE: one text of one task. OUT OF SCOPE: rich text and several fields (use a Form).
 *
 * @registryCategory atomic
 * @registryTags text edit inline title description
 */
export function InlineText({
	value,
	action,
	valueParam = 'value',
	params,
	multiline = false,
	placeholder,
	maxLength,
	allowEmpty = false,
	readOnly = false,
	ariaLabel = 'Text',
	collapsedLines = 0,
	textClass = 'text-sm',
	onAction,
	actionPending,
}: InlineTextProps): React.ReactElement {
	const runner = useAction('InlineText', readOnly ? undefined : action, onAction, actionPending);
	const current = typeof value === 'string' ? value : '';
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(current);
	const [saving, setSaving] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [unfolded, setUnfolded] = useState(false);
	const changedElsewhere = useFollowedDraft(current, draft, setDraft, editing);
	// Enter makes the field read-only and the browser may then blur it: the guard keeps the blur from saving again.
	const guard = useRef(false);
	const cancelled = useRef(false);
	const restoreFocus = useRef(false);
	const field = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
	// One callback for the input and the textarea of dsl-ui: both hand their element here.
	const setField = useCallback((el: HTMLInputElement | HTMLTextAreaElement | null): void => {
		field.current = el;
	}, []);
	const display = useRef<HTMLButtonElement>(null);
	const box = useRef<HTMLSpanElement>(null);

	// Height = the content as the browser wraps it, capped; recomputed on input and on resize.
	const fit = useCallback((): void => {
		const el = field.current;
		if (!multiline || !el) {
			return;
		}
		el.style.maxHeight = 'min(60vh, 36rem)';
		el.style.height = 'auto';
		const needed = el.scrollHeight;
		if (needed <= 0) {
			// Not measurable (not laid out): the rows estimate stands.
			el.style.height = '';
			el.style.overflowY = 'hidden';
			return;
		}
		const cap = Math.min(window.innerHeight * 0.6, MAX_LINES * LINE_PX);
		el.style.height = `${Math.min(needed, cap)}px`;
		el.style.overflowY = needed > cap ? 'auto' : 'hidden';
	}, [multiline]);

	useLayoutEffect(() => {
		if (editing) {
			fit();
		}
	}, [editing, draft, fit]);

	useEffect(() => {
		if (!editing || !multiline) {
			return undefined;
		}
		window.addEventListener('resize', fit);
		const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => fit());
		if (box.current) {
			observer?.observe(box.current);
		}
		return () => {
			window.removeEventListener('resize', fit);
			observer?.disconnect();
		};
	}, [editing, multiline, fit]);

	useEffect(() => {
		if (editing) {
			const el = field.current;
			el?.focus();
			el?.setSelectionRange(el.value.length, el.value.length);
		} else if (restoreFocus.current) {
			restoreFocus.current = false;
			display.current?.focus();
		}
	}, [editing]);

	const start = (): void => {
		cancelled.current = false;
		guard.current = false;
		setDraft(current);
		setProblem(null);
		setEditing(true);
	};

	const finish = (focus: boolean): void => {
		restoreFocus.current = focus;
		setProblem(null);
		setEditing(false);
	};

	const save = async (): Promise<void> => {
		if (guard.current) {
			return;
		}
		const next = draft.trim();
		if (next === current.trim()) {
			finish(true);
			return;
		}
		if (next === '' && !allowEmpty) {
			setProblem('This text cannot be empty. Type something, or press Esc to cancel.');
			return;
		}
		guard.current = true;
		setProblem(null);
		setSaving(true);
		try {
			const ok = await runner.run({ ...(params ?? {}) }, { [valueParam]: next });
			if (ok) {
				finish(true);
			} else {
				setProblem('The change was not saved. The page shows the reason; fix it, or press Esc to cancel.');
			}
		} finally {
			guard.current = false;
			setSaving(false);
		}
	};

	const cancel = (): void => {
		cancelled.current = true;
		finish(true);
	};

	if (readOnly) {
		return (
			<span data-testid="inline-text" className={`whitespace-pre-wrap break-words ${textClass}`}>
				{current !== '' ? current : <span className="text-muted">{placeholder}</span>}
			</span>
		);
	}

	if (!editing) {
		// A text shorter than this many lines x characters never needs the fold.
		const foldable =
			collapsedLines > 0 &&
			(current.split('\n').length > collapsedLines || current.length > collapsedLines * CHARS_PER_LINE);
		const clamped = foldable && !unfolded;
		const button = (
			<div className={`w-full ${multiline ? 'whitespace-pre-wrap' : ''} ${textClass}`}>
				<TextButton
					fullWidth
					hoverIcon="pencil"
					elementRef={display}
					ariaLabel={`Edit ${ariaLabel}`}
					disabled={!runner.available}
					disabledReason={runner.unavailableReason}
					data={{ testid: 'inline-text' }}
					onClick={start}
				>
					<span
						data-clamped={clamped ? 'true' : undefined}
						style={
							clamped
								? {
										display: '-webkit-box',
										WebkitLineClamp: collapsedLines,
										WebkitBoxOrient: 'vertical',
										overflow: 'hidden',
									}
								: undefined
						}
						className={current === '' ? 'text-muted' : ''}
					>
						{current !== '' ? current : placeholder}
					</span>
				</TextButton>
			</div>
		);
		// The reason the text cannot be edited is the tooltip of the display button (nothing is drawn when the action is available).
		const tipped = button;
		if (!foldable) {
			return tipped;
		}
		return (
			<div className="flex w-full flex-col items-start gap-2">
				{tipped}
				<ButtonAction
					label={unfolded ? 'Show less' : 'Show more'}
					variant="ghost"
					size="xs"
					ariaExpanded={unfolded}
					onClick={() => setUnfolded(open => !open)}
				/>
			</div>
		);
	}

	const onChange = (next: string): void => {
		setDraft(next);
		setProblem(null);
	};
	const onKeyDown = (event: React.KeyboardEvent): void => {
		if (event.key === 'Escape') {
			event.preventDefault();
			cancel();
		} else if (event.key === 'Enter' && (!multiline || event.ctrlKey || event.metaKey)) {
			event.preventDefault();
			void save();
		}
	};
	// Leaving the editor never saves: a changed text stays until the check or Enter. An untouched one just closes.
	const onLeave = (event: React.FocusEvent<HTMLElement>): void => {
		if (cancelled.current || guard.current || event.currentTarget.contains(event.relatedTarget as Node | null)) {
			return;
		}
		if (draft.trim() === current.trim()) {
			finish(false);
		}
	};
	// The look is the text itself (dsl-ui `inherit`): the size and colour come from the box around it.
	const fieldNode = multiline ? (
		<FieldTextarea
			elementRef={setField}
			label={ariaLabel}
			hideLabel
			look="inherit"
			value={draft}
			onChange={onChange}
			rows={estimateRows(draft)}
			maxLength={maxLength}
			placeholder={placeholder}
			readOnly={saving}
			invalid={problem !== null}
			busy={saving}
			onKeyDown={onKeyDown}
		/>
	) : (
		<FieldText
			ref={setField}
			label={ariaLabel}
			hideLabel
			look="inherit"
			value={draft}
			onChange={onChange}
			maxLength={maxLength}
			placeholder={placeholder}
			readOnly={saving}
			invalid={problem !== null}
			aria-busy={saving}
			onKeyDown={onKeyDown}
		/>
	);
	const hint = multiline ? 'Ctrl+Enter' : 'Enter';

	return (
		<span data-testid="inline-text" className={`flex w-full flex-col ${GAP_CONTROLS}`}>
			<span className={`flex w-full items-start ${GAP_CONTROLS}`} onBlur={onLeave}>
				<span ref={box} className={`min-w-0 flex-1 ${textClass}`}>
					{fieldNode}
				</span>
				<span data-testid="inline-text-actions" className={`flex shrink-0 ${GAP_CONTROLS}`}>
					<IconButton
						icon={
							saving ? (
								<Loader2
									data-testid="inline-text-spinner"
									size={ICON_SIZE}
									aria-hidden="true"
									className="animate-spin"
								/>
							) : (
								<Check size={ICON_SIZE} aria-hidden="true" />
							)
						}
						size="icon-sm"
						aria-label={`Save ${ariaLabel}`}
						tooltip={`Save (${hint})`}
						disabled={saving}
						onMouseDown={event => event.preventDefault()}
						onClick={() => void save()}
					/>
					<IconButton
						icon={<X size={ICON_SIZE} aria-hidden="true" />}
						size="icon-sm"
						aria-label={`Cancel editing ${ariaLabel}`}
						tooltip="Cancel (Esc)"
						disabled={saving}
						onMouseDown={event => event.preventDefault()}
						onClick={cancel}
					/>
				</span>
			</span>
			{maxLength !== undefined ? (
				<span data-testid="inline-text-counter" className="text-xs text-muted">
					{draft.length}/{maxLength}
				</span>
			) : null}
			{problem ? (
				<span role="alert" className="text-xs text-warning-text">
					{problem}
				</span>
			) : null}
			{changedElsewhere ? (
				<span role="alert" className="text-xs text-warning-text">
					This text was changed elsewhere while you were editing: saving replaces it. Press Esc to see the new text.
				</span>
			) : null}
		</span>
	);
}
