/**
 * @fork
 * @upstream none
 * @lacks the toolbar of a kanban board (link to the task list, finished-tasks window, configure buttons, live state pill); dsl-ui has no board
 * @considered HorizontalStack, FieldSelect, CompactSelect, Tooltip, ButtonAction
 */
import React from 'react';
import { LayoutTemplate, Settings2 } from 'lucide-react';
import { ButtonAction, ButtonLink, CompactSelect, Tooltip } from '@wadeck-app/dsl-ui';
import { TONE_PILL } from '../../tones.js';
import {
	GAP_CONTROLS,
	ICON_SIZE,
	PILL_RADIUS,
	PILL_TEXT,
} from '../../ui/forks/tokens.js';
import { FINISHED_FOR_OPTIONS, isFinishedFor } from '../boardModel.js';
import type { FinishedChoice } from '../boardModel.js';
import type { LiveState } from '../useLiveBoard.js';
import { FINISHED_HINT } from './ColumnsEditor.js';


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
				<ButtonLink to={props.tasksHref} label="Open in Tasks" variant="secondary" size="sm" />
			) : (
				<span />
			)}
			<div className="flex flex-wrap items-center gap-2">
				{canConfigure ? (
					<label className={`inline-flex items-center ${GAP_CONTROLS} ${PILL_TEXT} text-content`}>
						<span className="text-xs text-muted">Finished</span>
						<CompactSelect
							ariaLabel="Finished tasks shown for"
							tooltip={FINISHED_HINT}
							value={props.finishedFor ?? 'none'}
							disabled={sortBusy}
							options={[...FINISHED_FOR_OPTIONS]}
							onChange={value => props.onPickFinished(isFinishedFor(value) ? value : 'none')}
						/>
					</label>
				) : null}
				{sortBusy && finishedSaving ? (
					<span role="status" data-testid="kanban-finished-pending" className="text-xs text-muted">
						Saving the finished tasks setting
					</span>
				) : null}
				{canConfigure ? (
					<ButtonAction
						label="Configure cards"
						variant="secondary"
						size="sm"
						icon={<LayoutTemplate size={ICON_SIZE} aria-hidden="true" />}
						data={{ testid: 'kanban-configure-cards' }}
						disabled={props.configuring}
						onClick={props.onConfigureCards}
					/>
				) : null}
				{canConfigure ? (
					<ButtonAction
						label="Configure columns"
						variant="secondary"
						size="sm"
						icon={<Settings2 size={ICON_SIZE} aria-hidden="true" />}
						data={{ testid: 'kanban-configure' }}
						disabled={props.cardsOpen}
						onClick={props.onConfigureColumns}
					/>
				) : null}
				{props.hasProject ? (
					<Tooltip content={LIVE_HINT[props.link]}>
						<span
							data-testid="kanban-live"
							className={`inline-flex items-center ${PILL_RADIUS} px-2 text-xs font-medium ${TONE_PILL[LIVE_TONE[props.link]]}`}
						>
							{LIVE_TEXT[props.link]}
						</span>
					</Tooltip>
				) : null}
			</div>
		</div>
	);
}
