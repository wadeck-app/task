/**
 * @fork
 * @upstream none
 * @lacks the settings of a task board drawn in a page: the columns, the finished-task window and the card layout of one project, each with its own Save; dsl-ui has no editor of an ordered list with groups
 * @considered Section, Collapsible, FieldSelect, Notice
 */
import React, { useMemo, useRef, useState } from 'react';
import { Notice } from '@wadeck-app/dsl-ui';
import { ColumnsEditor } from '../../../kanban/editor/forks/ColumnsEditor.js';
import { CardLayoutEditor } from '../../../kanban/editor/forks/CardLayoutEditor.js';
import { useAction } from '../../../actions/useAction.js';
import type { ActionHandler } from '../../../actions/useAction.js';
import { REFRESH_FIX, missingPropText } from '../../../shared/authoring.js';
import { normalizeColumns } from '../../../kanban/boardModel.js';
import type { BoardColumnData, BoardStatusData, LayoutColumn } from '../../../kanban/boardModel.js';
import { layoutOf, useLiveBoard } from '../../../kanban/useLiveBoard.js';
import type { BoardStream } from '../../../kanban/useLiveBoard.js';
import { useMounted } from '../../../kanban/useBoardMoves.js';
import { useBoardSaves } from '../../../kanban/useBoardSaves.js';

export interface BoardSettingsProps {
	/**
	 * The project reference, RAW: id, name or alias as the page route has it (`$route.project`). Without it nothing can be
	 * read or saved, and the component says so.
	 */
	projectParam: string;
	/** The board as the route answers it (`columns` of `GET /tasks/board`): the view's `board` source. Required: without it nothing can be edited and the component says so. */
	columns?: BoardColumnData[];
	/** The stored layout (`config` of the board answer): the editors start from it. */
	config?: { isDefault?: boolean; columns?: LayoutColumn[]; finishedFor?: string; card?: unknown };
	/** Every status of the project (`allStatuses` of the board answer), for the editor. */
	allStatuses?: BoardStatusData[];
	/** The version of that answer. */
	version?: string;
	/** The view's source reload (`onRefresh: $ctx.$refresh`): the board source is read again after a save or a change. Required. */
	onRefresh?: (source: string) => Promise<unknown>;
	/** Name of the `$actions` entry that stores the columns (PUT /board/config). Required. */
	saveLayoutAction?: string;
	/** Name of the `$actions` entry that resets the columns (DELETE /board/config). Required. */
	resetLayoutAction?: string;
	/** Name of the `$actions` entry that stores the card layout (PUT /board/card). Required. */
	saveCardsAction?: string;
	/** Name of the `$actions` entry that resets the card layout (DELETE /board/card). Required. */
	resetCardsAction?: string;
	/** The board cannot be changed: a notice replaces the editors. */
	readOnly?: boolean;
	/**
	 * The view's stream source (`events: $sources.boardEvents`, `$type: sse` on GET /board/events). Required: without it the settings do not follow the changes and says so.
	 */
	events?: BoardStream;
	/**
	 * Runs an action of the view's `$actions`. Defaults to the page's `ctx.onAction`.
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
 * The settings of the board of one project, in the page (no dialog): the columns with their statuses, sorts and the "finished
 * for" window, then the layout of the cards. Both are the editors of the board's own dialogs ("Configure columns" and
 * "Configure cards"), drawn inline, and use the same routes. Each section has its own Save and Reset; Cancel (or leaving a
 * dirty draft) asks before dropping the changes. Its data is the view's `board` source (reloaded through `onRefresh`), so a change
 * made elsewhere shows after a save here.
 *
 * IN SCOPE: the columns, the finished window and the cards of one project's board. OUT OF SCOPE: showing or moving tasks (the
 * board does), changing the statuses themselves.
 *
 * @registryCategory composite
 * @registryTags kanban board settings columns cards configuration
 */
export function BoardSettings({
	projectParam,
	columns,
	config,
	allStatuses,
	version = '',
	onRefresh,
	saveLayoutAction,
	resetLayoutAction,
	saveCardsAction,
	resetCardsAction,
	readOnly,
	events,
	onAction,
	actionPending,
}: BoardSettingsProps): React.ReactElement {
	// Only the first value matters: the board follows the server after that.
	const initial = useMemo((): { columns: BoardColumnData[] | undefined; problem: string | null } => {
		if (columns === undefined) {
			return { columns: undefined, problem: null };
		}
		try {
			return { columns: normalizeColumns(columns), problem: null };
		} catch (error) {
			return {
				columns: [],
				problem: `BoardSettings: columns is not valid: ${error instanceof Error ? error.message : String(error)}.`,
			};
		}
	}, []);
	const live = useLiveBoard({
		who: 'BoardSettings',
		columns: initial.columns,
		version,
		projectParam: projectParam ?? '',
		events,
		layout: config === undefined ? null : layoutOf({ config, allStatuses }),
		...(onRefresh === undefined
			? {}
			: { refresh: onRefresh, current: { columns, version, config, allStatuses, hiddenNote: null, finishedNote: null } }),
	});
	// The first connection takes a moment: only a connection that was open and dropped is worth a warning here.
	const wasConnected = useRef(false);
	wasConnected.current ||= events?.connected === true;
	const saveLayoutRunner = useAction('BoardSettings', saveLayoutAction, onAction, actionPending);
	const resetLayoutRunner = useAction('BoardSettings', resetLayoutAction, onAction, actionPending);
	const saveCardsRunner = useAction('BoardSettings', saveCardsAction, onAction, actionPending);
	const resetCardsRunner = useAction('BoardSettings', resetCardsAction, onAction, actionPending);
	const given = (name: string | undefined): boolean => name !== undefined && name !== '';
	const mounted = useMounted();
	const saves = useBoardSaves({
		who: 'BoardSettings',
		actions: {
			saveLayout: saveLayoutRunner,
			resetLayout: resetLayoutRunner,
			saveCards: saveCardsRunner,
			resetCards: resetCardsRunner,
			has: {
				saveLayout: given(saveLayoutAction),
				resetLayout: given(resetLayoutAction),
				saveCards: given(saveCardsAction),
				resetCards: given(resetCardsAction),
			},
			params: undefined,
		},
		live,
		mounted,
		projectParam: projectParam ?? '',
	});
	// A counter per editor: a new value remounts it, which drops its draft (after a Save, or a confirmed Discard).
	const [columnsKey, setColumnsKey] = useState(0);
	const [cardsKey, setCardsKey] = useState(0);

	const hasProject = (projectParam ?? '') !== '';
	const layout = live.meta.layout;
	let body: React.ReactElement | null = null;
	if (!live.loaded) {
		// Nothing was given yet: the view's `$if` normally hides the component until its `board` source answered.
		body = (
			<p role="status" className="m-0 text-sm text-muted">
				Loading board settings
			</p>
		);
	} else if (readOnly === true) {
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
			{initial.problem === null ? null : <Notice variant="danger" label={initial.problem} />}
			{columns === undefined ? (
				<Notice
					variant="danger"
					label={missingPropText(
						'BoardSettings',
						'columns',
						'Nothing can be edited. Declare the `board` source under `$sources` of the view (GET /api/modules/task/tasks/board?project={project}) and bind `columns: $sources.board.columns` and `config: $sources.board.config`; see project-board-settings.yaml.'
					)}
				/>
			) : null}
			{live.problem !== null ? <Notice variant="danger" label={live.problem} /> : null}
			{onRefresh === undefined ? <Notice variant="danger" label={missingPropText('BoardSettings', 'onRefresh', REFRESH_FIX)} /> : null}
			{wasConnected.current && live.link === 'disconnected' ? (
				<Notice
					variant="warning"
					label="Disconnected from the live updates: these settings may be out of date. It reconnects by itself; reload the page if it does not."
				/>
			) : null}
			{events === undefined && hasProject ? (
				<Notice variant="danger" label={missingPropText('BoardSettings', 'events', 'The board does not follow the changes. Declare `boardEvents: { $type: sse, url: /api/modules/task/board/events?project={project} }` under `$sources` of the view and bind `events: $sources.boardEvents`; if it is bound, the stream could not be opened (see the notification).')} />
			) : null}
			{body}
		</div>
	);
}
