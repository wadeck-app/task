/**
 * @fork
 * @upstream none
 * @lacks a board of the tasks of one project by status column with drag and drop, per-column sorts and groups, card layout and live updates; dsl-ui has no board
 * @considered DataTable, SplitPane, ListRowGroup
 */
import React, { useMemo } from 'react';
import { useAction } from '../../../actions/useAction.js';
import { REFRESH_FIX, missingActionFix, missingPropText } from '../../../shared/authoring.js';
import type { ActionHandler } from '../../../actions/useAction.js';
import { isBoardEmpty, normalizeColumns } from '../../../kanban/boardModel.js';
import type {
	BoardColumnData,
	BoardLayoutData,
	BoardStatusData,
	FinishedChoice,
	LayoutColumn,
} from '../../../kanban/boardModel.js';
import { ColumnsEditor } from '../../../kanban/editor/forks/ColumnsEditor.js';
import { CardLayoutEditor } from '../../../kanban/editor/forks/CardLayoutEditor.js';
import { BoardNotes } from '../../../kanban/board/forks/BoardNotes.js';
import { BoardToolbar } from '../../../kanban/board/forks/BoardToolbar.js';
import { layoutOf, useLiveBoard } from '../../../kanban/useLiveBoard.js';
import type { BoardStream } from '../../../kanban/useLiveBoard.js';
import { useBoardMoves, useMounted } from '../../../kanban/useBoardMoves.js';
import { useBoardSaves } from '../../../kanban/useBoardSaves.js';
import { BoardColumns } from '../../../kanban/board/forks/BoardColumns.js';
import { ScrollModeSwitcher } from '../../../kanban/board/forks/ScrollModeSwitcher.js';
import { useScrollMode, useScrollSwitcherEnabled } from '../../../kanban/scrollMode.js';

export type { BoardCardData, BoardColumnData } from '../../../kanban/boardModel.js';

export interface KanbanBoardProps {
	/**
	 * The board as the route answers it (`columns` of `GET /tasks/board`): one entry per status in config order, each with
	 * its `cards`: the view's `board` source (`columns: $sources.board.columns`). Only the initial state: the board then follows the server
	 * by reloading that source (`onRefresh`). Required: without it nothing is drawn and the board says which prop to bind.
	 */
	columns?: BoardColumnData[];
	/** The stored layout of the board (`config` of the answer: `{ isDefault, columns: [{ name, statuses, sort? }], card? }`), for the "Configure columns" and "Configure cards" editors, the sort controls and the layout of the cards. Only the first value matters. */
	config?: { isDefault?: boolean; columns?: LayoutColumn[]; finishedFor?: string; card?: unknown };
	/** Every status of the project (`allStatuses` of the answer), for the editor. */
	allStatuses?: BoardStatusData[];
	/** The version of that answer; a `version` event with another value makes the board fetch again. */
	version?: string;
	/**
	 * The project reference, RAW: id, name or alias as the page route has it (`$route.project`). The component encodes it
	 * itself, once, in every url it builds (the page's 8-hex id is URL-safe, so it is unchanged). Without it the board cannot
	 * refresh or move cards.
	 */
	projectParam: string;
	/** Name of the `$actions` entry that changes a status. Called with `idParam`, `projectParam`, `status` in the params and `{ status }` as body. Required to move cards: without it the board says so and cards cannot be moved (unless `readOnly`). */
	moveAction?: string;
	/** Name of the `$actions` entry that stores the board columns (PUT /board/config, body = the whole setting). Required: without it a save fails with the YAML to add. */
	saveLayoutAction?: string;
	/** Name of the `$actions` entry that resets the board columns (DELETE /board/config). Required: without it a reset fails with the YAML to add. */
	resetLayoutAction?: string;
	/** Name of the `$actions` entry that stores the card layout (PUT /board/card, body = the layout). Required: without it a save fails with the YAML to add. */
	saveCardsAction?: string;
	/** Name of the `$actions` entry that resets the card layout (DELETE /board/card). Required: without it a reset fails with the YAML to add. */
	resetCardsAction?: string;
	/** Name of the param that carries the card id to `moveAction` (default `cardId`: a `{id}` of a body-less action is filled from the page by the shell). */
	idParam?: string;
	/** The `hiddenNote` of the first answer (tasks in statuses no column lists, which the board does not show); then the board follows the server. */
	hiddenNote?: string | null;
	/** The `finishedNote` of the first answer (finished tasks hidden by `finishedFor`, or shown for want of a date); then the board follows the server. */
	finishedNote?: string | null;
	/** No drag, no "Move to" menu. Left out: the `readOnly` of the board answer, else false. */
	readOnly?: boolean;
	/** The address of the project's task list (`tasksHref` of the board answer): draws the "Open in Tasks" link. Left out: no link. */
	tasksHref?: string;
	/** Shown when no task exists. Left out: the `emptyText` of the board answer, else "No tasks yet". */
	emptyText?: string;
	/**
	 * The view's source reload, bound as `$ctx.$refresh`. The board is read again by reloading the view's source `board` (after a save, a move, a change seen on the stream) and adopts its new props (`columns`, `version`, `config`, `allStatuses`, notes), held while a card is dragged. Required: left out, the board says so at its first refresh.
	 */
	onRefresh?: (source: string) => Promise<unknown>;
	/**
	 * The view's stream source (`events: $sources.boardEvents`, `$type: sse` on GET /board/events). Required: without it the board does not follow the changes and says so.
	 */
	events?: BoardStream;
	/**
	 * The other `{placeholders}` of the move action url.
	 * @resolveDeep
	 */
	params?: Record<string, unknown>;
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

/** The layout the page gave with its first columns (unknown keys dropped, like a fetched answer), or null when it gave none. */
function initialLayout(
	config: KanbanBoardProps['config'],
	allStatuses: KanbanBoardProps['allStatuses']
): BoardLayoutData | null {
	return config === undefined ? null : layoutOf({ config, allStatuses });
}

/**
 * A kanban board of the tasks of one project: a column per status, cards moved by drag and drop or with a "Move to"
 * menu on every card, kept up to date by itself (an event stream tells when the board changed; while it is down the board
 * says it is disconnected). While a card is dragged, every column is covered by one drop band per status (equal heights, in the
 * column's order); a move shows at once and goes back, with the reason, when the server refuses it. A column can be sorted
 * (status, priority, assignee, type, oldest, newest, longest, shortest); a sort that forms groups opens each group with a rule and a pill.
 * Statuses no column lists are not on the board; one muted line (`hiddenNote`) counts their tasks.
 *
 * IN SCOPE: showing and moving the cards of one project, the sort of each column. OUT OF SCOPE: editing a task (a card
 * links to its page), changing the statuses, placing a card by hand inside a column.
 *
 * @registryCategory composite
 * @registryTags kanban board columns status drag cards
 */
export function KanbanBoard({
	columns,
	config,
	allStatuses,
	version = '',
	projectParam,
	moveAction,
	saveLayoutAction,
	resetLayoutAction,
	saveCardsAction,
	resetCardsAction,
	idParam = 'cardId',
	hiddenNote,
	finishedNote,
	readOnly,
	emptyText,
	tasksHref,
	events,
	onRefresh,
	params,
	onAction,
	actionPending,
}: KanbanBoardProps): React.ReactElement {
	const initial = useMemo((): { columns: BoardColumnData[] | undefined; problem: string | null } => {
		if (columns === undefined) {
			return { columns: undefined, problem: null };
		}
		try {
			return { columns: normalizeColumns(columns), problem: null };
		} catch (error) {
			return {
				columns: [],
				problem: `KanbanBoard: columns is not valid: ${error instanceof Error ? error.message : String(error)}.`,
			};
		}
		// Only the first value matters: the board follows the server after that.
	}, []);
	const live = useLiveBoard({
		who: 'KanbanBoard',
		columns: initial.columns,
		version,
		projectParam: projectParam ?? '',
		events,
		layout: initialLayout(config, allStatuses),
		hiddenNote: hiddenNote ?? null,
		finishedNote: finishedNote ?? null,
		...(onRefresh === undefined
			? {}
			: {
					refresh: onRefresh,
					current: {
						columns,
						version,
						config,
						allStatuses,
						hiddenNote: hiddenNote ?? null,
						finishedNote: finishedNote ?? null,
					},
				}),
	});
	const mover = useAction('KanbanBoard', moveAction, onAction, actionPending);
	const saveLayoutRunner = useAction('KanbanBoard', saveLayoutAction, onAction, actionPending);
	const resetLayoutRunner = useAction('KanbanBoard', resetLayoutAction, onAction, actionPending);
	const saveCardsRunner = useAction('KanbanBoard', saveCardsAction, onAction, actionPending);
	const resetCardsRunner = useAction('KanbanBoard', resetCardsAction, onAction, actionPending);
	const mounted = useMounted();
	const [scrollMode, setScrollMode] = useScrollMode();
	const scrollSwitcher = useScrollSwitcherEnabled();

	const hasProject = (projectParam ?? '') !== '';
	const hasMoveAction = moveAction !== undefined && moveAction !== '';
	const isReadOnly = readOnly ?? live.meta.readOnly ?? false;
	const canMove = !isReadOnly && hasProject && hasMoveAction && mover.available;
	const { shown, moveNote, dismissMoveNote, view } = useBoardMoves({
		live,
		mover,
		mounted,
		canMove,
		params,
		projectParam,
		idParam,
	});
	const given = (name: string | undefined): boolean => name !== undefined && name !== '';
	const saves = useBoardSaves({
		who: 'KanbanBoard',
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
			params,
		},
		live,
		mounted,
		projectParam,
	});
	const { configuring, cardsOpen, configBusy } = saves;

	// An editor of the board (columns or cards) is open in a dialog over the board: the controls of the board stay drawn but disabled.
	const editing = configuring || cardsOpen;
	// The layout is the project's config: offered where the cards can be moved, once the answer carried it.
	const canConfigure = !isReadOnly && hasProject && live.loaded && live.meta.layout !== null;
	const layoutColumns = live.meta.layout?.columns ?? [];
	// Any save started from the board disables every board control until it ends.
	const sortBusy = (configBusy && !configuring) || editing;
	const pickFinished = (choice: FinishedChoice): void => {
		if (!canConfigure || configBusy) {
			return;
		}
		void saves.saveLayout(
			{ columns: layoutColumns, ...(choice === 'none' ? {} : { finishedFor: choice }) },
			'finished'
		);
	};

	// The saved layout of the cards: every card of the board is drawn with it (absent = the usual card).
	view.cardLayout = live.meta.layout?.card;
	const emptyMessage = emptyText ?? live.meta.emptyText ?? 'No tasks yet';
	let content: React.ReactElement | null;
	if (live.meta.blank || !live.loaded) {
		// Nothing to show (a blank answer), or the first load failed: the notice above says why.
		content = null;
	} else if (isBoardEmpty(shown)) {
		content = <p className="m-0 text-sm text-muted">{emptyMessage}</p>;
	} else {
		content = <BoardColumns view={view} mode={scrollMode} />;
	}

	return (
		<div data-testid="kanban-board" className="flex min-w-0 flex-col gap-4">
			<BoardToolbar
				tasksHref={tasksHref ?? null}
				canConfigure={canConfigure}
				hasProject={hasProject}
				link={live.link}
				finishedFor={live.meta.layout?.finishedFor}
				sortBusy={sortBusy}
				finishedSaving={saves.boardSave === 'finished'}
				configuring={configuring}
				cardsOpen={cardsOpen}
				onPickFinished={pickFinished}
				onConfigureCards={() => {
					saves.setCardError(null);
					saves.setCardsOpen(true);
				}}
				onConfigureColumns={() => {
					saves.setConfigError(null);
					saves.setConfiguring(true);
				}}
			/>
			{live.meta.hiddenNote !== null && !live.meta.blank ? (
				<p role="status" data-testid="kanban-hidden-note" className="m-0 text-xs text-muted">
					{live.meta.hiddenNote}
				</p>
			) : null}
			{live.meta.finishedNote !== null && !live.meta.blank ? (
				<p role="status" data-testid="kanban-finished-note" className="m-0 text-xs text-muted">
					{live.meta.finishedNote}
				</p>
			) : null}
			<BoardNotes
				leading={[{ key: 'columns', label: live.generation === 0 ? initial.problem : null, tone: 'danger' }]}
				moveNote={moveNote}
				onDismissMove={dismissMoveNote}
				trailing={[
					{ key: 'refresh', label: live.problem, tone: 'danger' },
					{ key: 'warning', label: live.meta.warning, tone: 'warning' },
					{
						key: 'project',
						label: hasProject
							? null
							: 'KanbanBoard: projectParam is missing, so the board cannot refresh or move cards.',
						tone: 'warning',
					},
					{
						key: 'action',
						label:
							hasMoveAction && !isReadOnly && hasProject && !mover.available
								? `KanbanBoard: cards cannot be moved (${mover.unavailableReason ?? 'moveAction is not set'}).`
								: null,
						tone: 'warning',
					},
					{
						key: 'moveAction',
						label:
							!hasMoveAction && !isReadOnly && hasProject
								? missingPropText(
										'KanbanBoard',
										'moveAction',
										`Cards cannot be moved. ${missingActionFix('moveAction', 'moveCard', '`moveCard: { $type: http, url: POST /api/modules/task/tasks/{cardId}/status?project={projectParam}&inlineErrors=true, resultKey: boardResult, reloadSources: true }`')}`
									)
								: null,
						tone: 'danger',
					},
					{
						key: 'onRefresh',
						label: onRefresh === undefined ? missingPropText('KanbanBoard', 'onRefresh', REFRESH_FIX) : null,
						tone: 'danger',
					},
					{
						key: 'columns-missing',
						label:
							columns === undefined
								? missingPropText(
										'KanbanBoard',
										'columns',
										'Nothing can be drawn. Declare the `board` source under `$sources` of the view (GET /api/modules/task/tasks/board?project={project}) and bind `columns: $sources.board.columns`; see board-page.yaml.'
									)
								: null,
						tone: 'danger',
					},
					{
						key: 'events',
						label: events === undefined && hasProject ? missingPropText('KanbanBoard', 'events', 'The board does not follow the changes. Declare `boardEvents: { $type: sse, url: /api/modules/task/board/events?project={project} }` under `$sources` of the view and bind `events: $sources.boardEvents`; if it is bound, the stream could not be opened (see the notification).') : null,
						tone: 'danger',
					},
					{ key: 'sort', label: editing ? null : saves.sortError, tone: 'danger' },
				]}
			/>
			{content}
			{configuring && live.meta.layout !== null ? (
				<ColumnsEditor
					layout={live.meta.layout}
					busy={configBusy}
					error={saves.configError}
					onSave={body => void saves.saveLayout(body, 'editor')}
					onReset={() => void saves.resetLayout()}
					onCancel={() => {
						saves.setConfiguring(false);
						saves.setConfigError(null);
					}}
				/>
			) : null}
			{cardsOpen && live.meta.layout !== null ? (
				<CardLayoutEditor
					layout={live.meta.layout.card}
					columns={live.columns}
					busy={saves.cardBusy}
					error={saves.cardError}
					onSave={body => void saves.saveCard(body)}
					onReset={() => void saves.resetCard()}
					onCancel={() => {
						saves.setCardsOpen(false);
						saves.setCardError(null);
					}}
				/>
			) : null}
			{/* Dev only (A/B of the two scroll modes, TASK-54): on only when the host enables the shared A/B experiments. */}
			{scrollSwitcher ?<ScrollModeSwitcher mode={scrollMode} onChange={setScrollMode} /> : null}
		</div>
	);
}
