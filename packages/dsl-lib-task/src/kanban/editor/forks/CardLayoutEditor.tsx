/**
 * @fork
 * @upstream none
 * @lacks the editor of the card layout of a board with a live preview, field order and styles; no dsl-ui editor of an ordered list of options with a preview
 * @considered Dialog, CheckboxGroup, FieldSelect, CompactSelect, Checkbox, IconButton, ButtonAction, Tooltip
 */
import { ArrowDown, ArrowUp } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ButtonAction, Checkbox, CompactSelect, IconButton, Tooltip } from '@wadeck-app/dsl-ui';
import { EditorFrame } from '../../../ui/forks/InlineEditor.js';
import { CONTROL_BORDER, CONTROL_RADIUS, GAP_BLOCKS, GAP_CONTROLS, ICON_SIZE } from '../../../ui/forks/tokens.js';
import { BoardCard } from '../../board/forks/BoardParts.js';
import type { BoardView } from '../../board/forks/BoardParts.js';
import type { BoardColumnData } from '../../boardModel.js';
import {
	CARD_FIELDS,
	draftFromLayout,
	draftToBody,
	FIELD_HINTS,
	FIELD_LABELS,
	hideField,
	layoutOfDraft,
	moveField,
	pickPreviewCards,
	showField,
	STYLE_LABELS,
	TITLE_LINES,
} from '../../cardLayout.js';
import type { CardBody, CardDraft, CardField, CardLayout, TitleLines } from '../../cardLayout.js';

export interface CardLayoutEditorProps {
	/** The stored layout of the cards; undefined = the usual card. */
	layout: CardLayout | undefined;
	/** The cards of the board: the preview shows three of them. */
	columns: readonly BoardColumnData[];
	/** A save or a reset is running. */
	busy: boolean;
	/** The route's message and hint of the last refused save or reset; null when there is none. */
	error: string | null;
	/** The body of PUT /board/card. */
	onSave: (body: CardBody) => void;
	onReset: () => void;
	onCancel: () => void;
	/** Drawn in the page (the board settings) instead of a modal dialog; the body is the same. */
	inline?: boolean;
}

/** The preview is read only: no move menu, no drag, nothing to do on a click. */
const PREVIEW_VIEW: BoardView = {
	columns: [],
	readOnly: true,
	busy: new Set<string>(),
	overStatus: null,
	dragging: null,
	startDrag: () => undefined,
	endDrag: () => undefined,
	zone: () => ({ onDragOver: () => undefined, onDragLeave: () => undefined, onDrop: () => undefined }),
	move: () => undefined,
};

/** What a field is called in a sentence (an aria-label). */
const spoken = (field: CardField): string => FIELD_LABELS[field].toLowerCase();

const sameDraft = (a: CardDraft, b: CardDraft): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The editor of the layout of the cards ("Configure cards"): a preview of three different cards at the top (real cards of the
 * board, completed with labelled samples), the title lines, then every field of a card: a checkbox to show it, buttons to move it
 * earlier or later among the shown ones, and a style when it has several. The hidden fields are listed after the shown ones. The
 * preview draws the draft with the same component as the board. Save stores it, "Reset to the usual card" removes the layout; the
 * rules (a field once, valid styles) are the server's and a refused save shows its message and hint.
 */
export function CardLayoutEditor({
	layout,
	columns,
	busy,
	error,
	onSave,
	onReset,
	onCancel,
	inline = false,
}: CardLayoutEditorProps): React.ReactElement {
	const [draft, setDraft] = useState<CardDraft>(() => draftFromLayout(layout));
	// The draft as the dialog opened: closing asks first once it differs (a live refresh of the layout does not reset it).
	const opened = useRef(JSON.stringify(draft));
	const dirty = JSON.stringify(draft) !== opened.current;
	const [announcement, setAnnouncement] = useState('');
	// The control to focus once the list is redrawn: a move keeps the focus on the field that moved.
	const focusAfter = useRef<{ field: CardField; direction: 'earlier' | 'later' } | null>(null);
	const list = useRef<HTMLOListElement>(null);
	const previewCards = useMemo(() => pickPreviewCards(columns), [columns]);
	const drawn = useMemo(() => layoutOfDraft(draft), [draft]);
	const shownCount = draft.items.filter(item => item.shown).length;

	useEffect(() => {
		const wanted = focusAfter.current;
		if (wanted === null) {
			return;
		}
		focusAfter.current = null;
		const other = wanted.direction === 'earlier' ? 'later' : 'earlier';
		const find = (direction: string): HTMLButtonElement | null =>
			list.current?.querySelector<HTMLButtonElement>(`[data-move="${wanted.field}:${direction}"]`) ?? null;
		const first = find(wanted.direction);
		const target = first !== null && !first.disabled ? first : find(other);
		target?.focus();
	}, [draft]);

	const move = (field: CardField, direction: -1 | 1): void => {
		const items = moveField(draft.items, field, direction);
		focusAfter.current = { field, direction: direction === -1 ? 'earlier' : 'later' };
		setDraft({ ...draft, items });
		const position = items.filter(item => item.shown).findIndex(item => item.field === field) + 1;
		setAnnouncement(`${FIELD_LABELS[field]} moved to position ${position} of ${shownCount}`);
	};

	const toggle = (field: CardField, on: boolean): void => {
		const items = on ? showField(draft.items, field) : hideField(draft.items, field);
		setDraft({ ...draft, items });
		if (on) {
			setAnnouncement(`${FIELD_LABELS[field]} shown at position ${shownCount + 1} of ${shownCount + 1}`);
		} else {
			setAnnouncement(`${FIELD_LABELS[field]} hidden`);
		}
	};

	const setStyle = (field: CardField, style: string): void =>
		setDraft({ ...draft, items: draft.items.map(item => (item.field === field ? { ...item, style } : item)) });

	const usual = layout === undefined;
	const unchanged = sameDraft(draft, draftFromLayout(layout));
	const firstHidden = draft.items.findIndex(item => !item.shown);
	let position = 0;

	return (
		<EditorFrame
			inline={inline}
			title={inline ? 'Cards' : 'Configure cards'}
			testId="card-editor"
			size="lg"
			dirty={dirty}
			busy={busy}
			onClose={onCancel}
			alert={error ?? undefined}
			footer={({ requestClose }) => (
				<>
					<span className="flex-1" />
					<Tooltip
						content={
							usual
								? 'The cards already have the usual layout'
								: 'Back to the usual card: id, title, priority, assignee, status'
						}
					>
						<ButtonAction
							label="Reset to the usual card"
							variant="secondary"
							size="sm"
							onClick={onReset}
							disabled={busy || usual}
						/>
					</Tooltip>
					<ButtonAction label="Cancel" variant="secondary" size="sm" onClick={requestClose} disabled={busy} />
					<ButtonAction
						label={busy ? 'Saving' : 'Save'}
						size="sm"
						onClick={() => onSave(draftToBody(draft))}
						disabled={busy || (usual && unchanged)}
						disabledReason={
							usual && unchanged ? 'Change a field first: the cards already have this layout' : undefined
						}
					/>
				</>
			)}
		>
			<p className="m-0 text-xs text-muted">
				Pick the fields a card shows and put them in order: the preview shows your changes on three cards. The
				title is always shown. A field a task has no value for is left out of its card.
			</p>
			<div
				role="group"
				aria-label="Card preview"
				data-testid="card-editor-preview"
				className={`flex min-w-0 flex-col ${GAP_CONTROLS}`}
			>
				<span aria-hidden="true" className="text-xs font-medium text-muted">
					Card preview
				</span>
				<div className={`grid max-sm:grid-cols-1 ${GAP_BLOCKS} sm:grid-cols-3`}>
					{previewCards.map(entry => (
						<div key={entry.card.id} className="flex min-w-0 flex-col gap-1">
							<BoardCard
								card={entry.card}
								view={PREVIEW_VIEW}
								showStatus={entry.showStatus}
								layout={drawn}
								preview
							/>
							<span className="text-xs text-muted">{entry.sample ? 'Sample' : 'Your task'}</span>
						</div>
					))}
				</div>
			</div>
			<p data-testid="card-editor-announce" role="status" aria-live="polite" className="sr-only">
				{announcement}
			</p>
			<label className={`flex flex-wrap items-center ${GAP_CONTROLS} text-xs text-muted`}>
				<span className="font-medium">Title lines</span>
				<CompactSelect
					ariaLabel="Title lines"
					value={String(draft.titleLines)}
					disabled={busy}
					options={TITLE_LINES.map(lines => ({
						value: String(lines),
						label: lines === 1 ? '1 line' : `${lines} lines`,
					}))}
					onChange={value => setDraft({ ...draft, titleLines: Number(value) as TitleLines })}
				/>
			</label>
			<ol ref={list} className={`m-0 flex list-none flex-col ${GAP_CONTROLS} p-0`}>
				{draft.items.map((item, index) => {
					const styles: readonly string[] = CARD_FIELDS[item.field];
					const here = item.shown ? ++position : 0;
					const hint = FIELD_HINTS[item.field];
					return (
						<React.Fragment key={item.field}>
							{index === firstHidden ? (
								<li role="presentation" className="pt-1 text-xs font-medium text-muted">
									Not on the card
								</li>
							) : null}
							<li
								data-testid="card-editor-row"
								data-field={item.field}
								data-shown={item.shown ? 'true' : 'false'}
								className={`flex flex-col gap-1 ${CONTROL_RADIUS} ${CONTROL_BORDER} p-2 ${item.shown ? '' : 'bg-muted-bg'}`}
							>
								<div className={`flex flex-wrap items-center ${GAP_CONTROLS}`}>
									<label
										className={`flex min-w-[9rem] flex-1 cursor-pointer items-center ${GAP_CONTROLS} text-sm text-content`}
									>
										<Checkbox
											aria-label={`Show ${spoken(item.field)}`}
											checked={item.shown}
											disabled={busy}
											onChange={event => toggle(item.field, event.target.checked)}
										/>
										<span className={item.shown ? 'font-medium' : 'text-muted'}>
											{FIELD_LABELS[item.field]}
										</span>
										{item.shown ? <span className="text-xs text-muted">{`(${here})`}</span> : null}
									</label>
									{styles.length > 0 ? (
										<CompactSelect
											ariaLabel={`Style of ${spoken(item.field)}`}
											value={item.style}
											disabled={busy || !item.shown}
											options={styles.map(style => ({
												value: style,
												label: STYLE_LABELS[style] ?? style,
											}))}
											onChange={value => setStyle(item.field, value)}
										/>
									) : null}
									<IconButton
										icon={<ArrowUp size={ICON_SIZE} aria-hidden="true" />}
										variant="secondary"
										size="icon-sm"
										aria-label={`Move ${spoken(item.field)} earlier`}
										tooltip={item.shown ? 'Move earlier' : 'Show the field to move it'}
										disabled={busy || !item.shown || here === 1}
										onClick={() => move(item.field, -1)}
										data-move={`${item.field}:earlier`}
									/>
									<IconButton
										icon={<ArrowDown size={ICON_SIZE} aria-hidden="true" />}
										variant="secondary"
										size="icon-sm"
										aria-label={`Move ${spoken(item.field)} later`}
										tooltip={item.shown ? 'Move later' : 'Show the field to move it'}
										disabled={busy || !item.shown || here === shownCount}
										onClick={() => move(item.field, 1)}
										data-move={`${item.field}:later`}
									/>
								</div>
								{hint !== undefined ? <p className="m-0 text-xs text-muted">{hint}</p> : null}
							</li>
						</React.Fragment>
					);
				})}
			</ol>
		</EditorFrame>
	);
}
