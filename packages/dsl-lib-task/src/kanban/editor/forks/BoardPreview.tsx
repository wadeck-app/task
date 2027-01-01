/**
 * @fork
 * @upstream none
 * @lacks a miniature of a kanban board drawn from an unsaved draft (one small box per column, statuses in order, hidden ones muted); dsl-ui has no board
 * @considered Card, Badge, HorizontalStack
 */
import React from 'react';
import { CONTROL_BORDER, CONTROL_RADIUS, GAP_CONTROLS, PILL_RADIUS } from '../../../ui/forks/tokens.js';
import { TONE_DOT, toneOf } from '../../../shared/tones.js';
import { sortOption } from '../../boardModel.js';
import type { BoardStatusData } from '../../boardModel.js';
import { shownName } from '../../columnsDraft.js';
import type { DraftColumn } from '../../columnsDraft.js';

/**
 * The board as the draft would draw it, live: one small box per column in order (name, sort, statuses in order), the hidden
 * statuses in a muted box at the end.
 */
export function BoardPreview({
	draft,
	hidden,
	byName,
}: {
	draft: readonly DraftColumn[];
	hidden: readonly string[];
	byName: ReadonlyMap<string, BoardStatusData>;
}): React.ReactElement {
	const statusChip = (status: string): React.ReactElement => (
		<span
			key={status}
			data-testid="columns-editor-preview-status"
			className={`inline-flex min-w-0 max-w-full items-center gap-1 ${PILL_RADIUS} bg-surface px-1.5 text-xs text-content`}
		>
			<span
				aria-hidden="true"
				className={`inline-block h-1.5 w-1.5 shrink-0 ${PILL_RADIUS} ${TONE_DOT[toneOf(byName.get(status)?.tone)]}`}
			/>
			<span className="min-w-0 truncate">{status}</span>
		</span>
	);
	return (
		<div
			role="group"
			aria-label="Board preview"
			data-testid="columns-editor-preview"
			className={`flex min-w-0 flex-col gap-1`}
		>
			<span aria-hidden="true" className="text-xs font-medium text-muted">
				Board preview
			</span>
			<ol className={`m-0 flex min-w-0 list-none max-sm:flex-col ${GAP_CONTROLS} p-0 pb-1 sm:overflow-x-auto`}>
				{draft.map(column => (
					<li
						key={column.id}
						data-testid="columns-editor-preview-column"
						className={`flex max-sm:w-full flex-col gap-1 sm:w-36 sm:shrink-0 ${CONTROL_RADIUS} ${CONTROL_BORDER} bg-muted-bg p-2`}
					>
						<span
							data-testid="columns-editor-preview-name"
							className="min-w-0 truncate text-xs font-semibold text-content"
						>
							{shownName(column.name)}
						</span>
						<span data-testid="columns-editor-preview-sort" className="text-xs text-muted">
							{sortOption(column.sort).label}
						</span>
						<span className="flex min-w-0 flex-wrap gap-1">{column.statuses.map(statusChip)}</span>
					</li>
				))}
				{hidden.length > 0 ? (
					<li
						data-testid="columns-editor-preview-hidden"
						className={`flex max-sm:w-full flex-col gap-1 sm:w-36 sm:shrink-0 ${CONTROL_RADIUS} border border-dashed border-border p-2 text-xs text-muted`}
					>
						<span className="font-semibold">Hidden</span>
						<span className="flex min-w-0 flex-wrap gap-1 opacity-70">{hidden.map(statusChip)}</span>
					</li>
				) : null}
			</ol>
		</div>
	);
}
