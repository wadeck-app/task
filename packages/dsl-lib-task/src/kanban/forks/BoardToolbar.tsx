/**
 * @fork
 * @upstream none
 * @lacks the toolbar of a kanban board (link to the task list, finished-tasks window, configure buttons, live state pill); dsl-ui has no board
 * @considered HorizontalStack, FieldSelect
 */
import React from 'react';
import { LayoutTemplate, Settings2 } from 'lucide-react';
import { TONE_PILL } from '../../tones.js';
import {
	CONTROL_BORDER,
	CONTROL_H,
	CONTROL_RADIUS,
	FIELD_CLASS,
	FOCUS_RING,
	GAP_CONTROLS,
	ICON_SIZE,
	PILL_RADIUS,
	PILL_TEXT,
} from '../../ui/forks/tokens.js';
import { FINISHED_FOR_OPTIONS, isFinishedFor } from '../boardModel.js';
import type { FinishedChoice } from '../boardModel.js';
import type { LiveState } from '../useLiveBoard.js';
import { FINISHED_HINT } from './ColumnsEditor.js';

const CONFIGURE_BUTTON_CLASS = `inline-flex ${CONTROL_H} items-center ${GAP_CONTROLS} ${CONTROL_RADIUS} ${CONTROL_BORDER} bg-surface px-3 ${PILL_TEXT} text-content hover:bg-muted-bg ${FOCUS_RING}`;

const LIVE_TEXT = { live: 'Live', reconnecting: 'Reconnecting', polling: 'Polling' } as const;
const LIVE_TONE = { live: 'success', reconnecting: 'warning', polling: 'info' } as const;
const LIVE_HINT = {
	live: 'Cards update by themselves when a task changes',
	reconnecting: 'The live connection is not open; trying again',
	polling: 'No live connection: the board is fetched again every few seconds',
} as const;

export interface BoardToolbarProps {
	tasksHref: string | null;
	canConfigure: boolean;
	hasProject: boolean;
	link: LiveState;
	finishedFor: string | undefined;
	/** Every board control is disabled while a save runs or an editor is open. */
	sortBusy: boolean;
	/** The finished-tasks setting is saving. */
	finishedSaving: boolean;
	configuring: boolean;
	cardsOpen: boolean;
	onPickFinished: (choice: FinishedChoice) => void;
	onConfigureCards: () => void;
	onConfigureColumns: () => void;
}

export function BoardToolbar(props: BoardToolbarProps): React.ReactElement {
	const { canConfigure, finishedSaving, sortBusy } = props;
	return (
		<div className="flex flex-wrap items-center justify-between gap-2">
			{props.tasksHref !== null ? (
				<a href={props.tasksHref} data-testid="kanban-open-tasks" className={CONFIGURE_BUTTON_CLASS}>
					Open in Tasks
				</a>
			) : (
				<span />
			)}
			<div className="flex flex-wrap items-center gap-2">
				{canConfigure ? (
					<label className={`inline-flex items-center ${GAP_CONTROLS} ${PILL_TEXT} text-content`}>
						<span className="text-xs text-muted">Finished</span>
						<select
							aria-label="Finished tasks shown for"
							title={FINISHED_HINT}
							value={props.finishedFor ?? 'none'}
							disabled={sortBusy}
							aria-busy={finishedSaving || undefined}
							onChange={event => {
								const value = event.target.value;
								props.onPickFinished(isFinishedFor(value) ? value : 'none');
							}}
							className={`${FIELD_CLASS} cursor-pointer text-xs`}
						>
							{FINISHED_FOR_OPTIONS.map(option => (
								<option key={option.value} value={option.value}>
									{option.label}
								</option>
							))}
						</select>
					</label>
				) : null}
				{sortBusy && finishedSaving ? (
					<span role="status" data-testid="kanban-finished-pending" className="text-xs text-muted">
						Saving the finished tasks setting
					</span>
				) : null}
				{canConfigure ? (
					<button
						type="button"
						data-testid="kanban-configure-cards"
						disabled={props.configuring}
						onClick={props.onConfigureCards}
						className={CONFIGURE_BUTTON_CLASS}
					>
						<LayoutTemplate size={ICON_SIZE} aria-hidden="true" />
						Configure cards
					</button>
				) : null}
				{canConfigure ? (
					<button
						type="button"
						data-testid="kanban-configure"
						disabled={props.cardsOpen}
						onClick={props.onConfigureColumns}
						className={CONFIGURE_BUTTON_CLASS}
					>
						<Settings2 size={ICON_SIZE} aria-hidden="true" />
						Configure columns
					</button>
				) : null}
				{props.hasProject ? (
					<span
						data-testid="kanban-live"
						title={LIVE_HINT[props.link]}
						className={`inline-flex items-center ${PILL_RADIUS} px-2 text-xs font-medium ${TONE_PILL[LIVE_TONE[props.link]]}`}
					>
						{LIVE_TEXT[props.link]}
					</span>
				) : null}
			</div>
		</div>
	);
}
