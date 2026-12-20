/**
 * @fork
 * @upstream none
 * @lacks the settings of a task board drawn in a page: the columns, the finished-task window and the card layout of one project, each with its own Save; dsl-ui has no editor of an ordered list with groups
 * @considered Section, Collapsible, FieldSelect, Notice
 */
import React, { useState } from 'react';
import { Notice } from '@wadeck-app/dsl-ui';
import { getApiBase } from '../../runtime-config.js';
import { ColumnsEditor } from '../../kanban/forks/ColumnsEditor.js';
import { CardLayoutEditor } from '../../kanban/forks/CardLayoutEditor.js';
import { useLiveBoard } from '../../kanban/useLiveBoard.js';
import { useMounted } from '../../kanban/useBoardMoves.js';
import { useBoardSaves } from '../../kanban/useBoardSaves.js';

export interface BoardSettingsProps {
	/**
	 * The project reference, RAW: id, name or alias as the page route has it (`$route.project`). Without it nothing can be
	 * read or saved, and the component says so.
	 */
	projectParam: string;
	/** Route that answers the board (it carries the layout the editors start from), below `apiBase` (default `/tasks/board`). */
	boardPath?: string;
	/** Route that stores the column layout and the finished-task window (PUT to save, DELETE to reset), below `apiBase` (default `/board/config`). */
	configPath?: string;
	/** Route that stores the layout of the cards (PUT to save, DELETE to reset), below `apiBase` (default `/board/card`). */
	cardPath?: string;
	/** Route of the event stream (SSE, event `version`), below `apiBase` (default `/board/events`). */
	eventsPath?: string;
	/** Where the module API is mounted; defaults to the one `configureTaskUi` set. */
	apiBase?: string;
	/** Seconds between two fetches when the live stream is not available (default 20). */
	pollSeconds?: number;
}

const DEFAULT_POLL_SECONDS = 20;

/**
 * The settings of the board of one project, in the page (no dialog): the columns with their statuses, sorts and the "finished
 * for" window, then the layout of the cards. Both are the editors of the board's own dialogs ("Configure columns" and
 * "Configure cards"), drawn inline, and use the same routes. Each section has its own Save and Reset; Cancel (or leaving a
 * dirty draft) asks before dropping the changes. Reads its own data and follows the board, so a change made elsewhere shows
 * after a save here.
 *
 * IN SCOPE: the columns, the finished window and the cards of one project's board. OUT OF SCOPE: showing or moving tasks (the
 * board does), changing the statuses themselves.
 *
 * @registryCategory composite
 * @registryTags kanban board settings columns cards configuration
 */
export function BoardSettings({
	projectParam,
	boardPath = '/tasks/board',
	configPath = '/board/config',
	cardPath = '/board/card',
	eventsPath = '/board/events',
	apiBase,
	pollSeconds = DEFAULT_POLL_SECONDS,
}: BoardSettingsProps): React.ReactElement {
	const validPoll = typeof pollSeconds === 'number' && Number.isFinite(pollSeconds) && pollSeconds > 0;
	const live = useLiveBoard({
		columns: undefined,
		version: '',
		projectParam: projectParam ?? '',
		boardPath,
		eventsPath,
		apiBase: apiBase ?? getApiBase(),
		pollSeconds: validPoll ? pollSeconds : DEFAULT_POLL_SECONDS,
	});
	const mounted = useMounted();
	const saves = useBoardSaves({
		live,
		mounted,
		projectParam: projectParam ?? '',
		configPath,
		cardPath,
		apiBase: () => apiBase ?? getApiBase(),
	});
	// A counter per editor: a new value remounts it, which drops its draft (after a Save, or a confirmed Discard).
	const [columnsKey, setColumnsKey] = useState(0);
	const [cardsKey, setCardsKey] = useState(0);

	const hasProject = (projectParam ?? '') !== '';
	const layout = live.meta.layout;
	let body: React.ReactElement | null = null;
	if (live.loading) {
		body = (
			<p role="status" className="m-0 text-sm text-muted">
				Loading board settings
			</p>
		);
	} else if (live.loaded && live.meta.readOnly === true) {
		body = <Notice variant="warning" label="This board is read only: its settings cannot be changed." />;
	} else if (live.loaded && layout === null) {
		body = (
			<Notice
				variant="warning"
				label="The board answered without its layout, so the settings cannot be edited. Update the task module and reload the page."
			/>
		);
	} else if (layout !== null) {
		body = (
			<>
				<ColumnsEditor
					key={`columns-${columnsKey}`}
					inline
					layout={layout}
					busy={saves.configBusy}
					error={saves.configError}
					onSave={next =>
						void saves.saveLayout(next).then(saved => {
							if (saved && mounted.current) {
								setColumnsKey(key => key + 1);
							}
						})
					}
					onReset={() =>
						void saves.resetLayout().then(saved => {
							if (saved && mounted.current) {
								setColumnsKey(key => key + 1);
							}
						})
					}
					onCancel={() => {
						saves.setConfigError(null);
						setColumnsKey(key => key + 1);
					}}
				/>
				<CardLayoutEditor
					key={`cards-${cardsKey}`}
					inline
					layout={layout.card}
					columns={live.columns}
					busy={saves.cardBusy}
					error={saves.cardError}
					onSave={next =>
						void saves.saveCard(next).then(saved => {
							if (saved && mounted.current) {
								setCardsKey(key => key + 1);
							}
						})
					}
					onReset={() =>
						void saves.resetCard().then(saved => {
							if (saved && mounted.current) {
								setCardsKey(key => key + 1);
							}
						})
					}
					onCancel={() => {
						saves.setCardError(null);
						setCardsKey(key => key + 1);
					}}
				/>
			</>
		);
	}

	return (
		<div data-testid="board-settings" className="flex min-w-0 flex-col gap-4">
			{hasProject ? null : (
				<Notice
					variant="warning"
					label="BoardSettings: projectParam is missing, so the board settings cannot be read or saved."
				/>
			)}
			{live.problem !== null ? <Notice variant="danger" label={live.problem} /> : null}
			{live.meta.warning !== null ? <Notice variant="warning" label={live.meta.warning} /> : null}
			{validPoll ? null : (
				<Notice
					variant="warning"
					label={`BoardSettings: pollSeconds must be a positive number (got ${String(pollSeconds)}); using ${DEFAULT_POLL_SECONDS}.`}
				/>
			)}
			{body}
		</div>
	);
}
