/**
 * @fork
 * @upstream none
 * @lacks the key and value metadata of a task, grouped by key prefix, with a popover to add or edit a pair where every change runs a page action; FieldKeyValueList is a form field saved with its form
 * @considered FieldKeyValueList, Collapsible, Popover, FieldText, ButtonAction, Tooltip
 */
import React, { useRef, useState } from 'react';
import { ButtonAction, Collapsible, FieldText, Text, Tooltip } from '@wadeck-app/dsl-ui';
import { groupMeta, keyPrefix, prefixTitle } from '../../../shared/metaGroups.js';
import type { MetaEntry } from '../../../shared/metaGroups.js';
import { pathKeyOf } from '../../../shared/pathKey.js';
import { useAction } from '../../../actions/useAction.js';
import { useFollowedDraft } from '../../../ui/useFollowedDraft.js';
import type { ActionHandler, ActionRunner } from '../../../actions/useAction.js';
import { ChipField } from '../../../ui/forks/ChipField.js';
import { MetaList } from '../../../ui/forks/MetaList.js';
import type { RowControls } from '../../../ui/forks/MetaList.js';
import { SuggestBox } from '../../../ui/forks/SuggestBox.js';
import type { SuggestOption } from '../../../ui/forks/SuggestBox.js';

export type { MetaEntry };

export interface MetaEditorProps {
	/** The metadata of the task, in display order. */
	entries: MetaEntry[];
	/** Name of the `$actions` entry that sets a key (also used to add one). The key and value travel in the JSON body. Without it values are not editable and there is no "+ Add" chip. */
	setAction?: string;
	/** Name of the `$actions` entry that removes a key (the x of each row). Without it there is no x. */
	removeAction?: string;
	/** Name of the key in the set body and in the remove params. The base64url key of a removed key is `<keyParam>Key`. */
	keyParam?: string;
	/** Name of the value in the set body. */
	valueParam?: string;
	/**
	 * The other `{placeholders}` of the action urls (`id`, `projectParam`...).
	 * @resolveDeep
	 */
	params?: Record<string, unknown>;
	/** Keys the project already uses, offered under the key input when adding a property. */
	keySuggestions?: string[];
	/** Draws the values only (with their copy buttons), whatever the actions. */
	readOnly?: boolean;
	/** Shown when there is no entry. */
	emptyText?: string;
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

const MAX_KEY_OPTIONS = 8;

interface PanelBase {
	setter: ActionRunner;
	params: Record<string, unknown> | undefined;
	keyParam: string;
	valueParam: string;
	close: () => void;
}

/** The popover of a row: its value in one input, Enter saves. */
function EditPanel({ entry, setter, params, keyParam, valueParam, close }: PanelBase & { entry: MetaEntry }) {
	const [draft, setDraft] = useState(entry.value);
	const [problem, setProblem] = useState<string | null>(null);
	const changedElsewhere = useFollowedDraft(entry.value, draft, setDraft, true);
	// Enter makes the field busy: a second Enter must not save again.
	const saving = useRef(false);

	const save = async (): Promise<void> => {
		if (saving.current) {
			return;
		}
		if (draft === entry.value) {
			close();
			return;
		}
		saving.current = true;
		try {
			const ok = await setter.run(params ?? {}, { [keyParam]: entry.key, [valueParam]: draft });
			if (ok) {
				close();
			} else {
				setProblem(`The value of "${entry.key}" was not saved. Fix it and press Enter, or Escape to cancel.`);
			}
		} finally {
			saving.current = false;
		}
	};

	return (
		<>
			<Tooltip content={entry.key} describe={false} shrinkable>
				<p className="truncate text-xs font-medium text-muted">{entry.key}</p>
			</Tooltip>
			<FieldText
				label={`Value of ${entry.key}`}
				hideLabel
				aria-busy={setter.busy || undefined}
				readOnly={setter.busy}
				autoFocus
				value={draft}
				onChange={next => {
					setDraft(next);
					setProblem(null);
				}}
				onKeyDown={event => {
					if (event.key === 'Enter') {
						event.preventDefault();
						void save();
					}
				}}
			/>
			<ButtonAction label="Save" ariaLabel="Save value" size="sm" onClick={() => void save()} />
			{problem ? (
				<p role="alert" className="text-xs text-warning-text">
					{problem}
				</p>
			) : null}
			{changedElsewhere ? (
				<p role="alert" className="text-xs text-warning-text">
					This value was changed elsewhere while you were editing: saving replaces it. Press Escape to see the new
					value.
				</p>
			) : null}
		</>
	);
}

/** The popover of "+ Add": a key with the known keys below it, then a value, then Save. */
function AddPanel({
	existing,
	keySuggestions,
	setter,
	params,
	keyParam,
	valueParam,
	close,
	onAdded,
}: PanelBase & { existing: MetaEntry[]; keySuggestions: string[]; onAdded: (key: string) => void }) {
	const [key, setKey] = useState('');
	const [value, setValue] = useState('');
	const [problem, setProblem] = useState<string | null>(null);
	const saving = useRef(false);
	const keyInput = useRef<HTMLInputElement>(null);
	const valueInput = useRef<HTMLInputElement>(null);

	const known = new Set(existing.map(e => e.key.toLowerCase()));
	const typed = key.trim().toLowerCase();
	const options: SuggestOption[] = keySuggestions
		.filter(k => !known.has(k.toLowerCase()) && (typed === '' || k.toLowerCase().includes(typed)))
		.slice(0, MAX_KEY_OPTIONS)
		.map(k => ({ key: k, label: k }));

	const add = async (): Promise<void> => {
		if (saving.current) {
			return;
		}
		const name = key.trim();
		if (name === '') {
			setProblem('Enter a key first.');
			keyInput.current?.focus();
			return;
		}
		if (existing.some(e => e.key.toLowerCase() === name.toLowerCase())) {
			setProblem(`The key "${name}" already exists: edit its value with its pencil button.`);
			return;
		}
		saving.current = true;
		try {
			const ok = await setter.run(params ?? {}, { [keyParam]: name, [valueParam]: value });
			if (ok) {
				onAdded(name);
				close();
			} else {
				setProblem(`"${name}" was not saved. Press Enter to retry, or Escape to cancel.`);
			}
		} finally {
			saving.current = false;
		}
	};

	const toValue = (name: string): void => {
		setKey(name);
		setProblem(null);
		valueInput.current?.focus();
	};

	return (
		<>
			<SuggestBox
				ariaLabel="New property key"
				placeholder="key"
				value={key}
				onChange={next => {
					setKey(next);
					setProblem(null);
				}}
				options={options}
				listLabel="Property keys"
				inputRef={keyInput}
				autoFocus
				onSubmit={highlighted => {
					if (highlighted) {
						toValue(highlighted.label);
					} else if (key.trim() === '') {
						setProblem('Enter a key first.');
					} else if (value === '') {
						valueInput.current?.focus();
					} else {
						void add();
					}
				}}
				onPick={option => toValue(option.label)}
			/>
			<FieldText
				ref={valueInput}
				label="New property value"
				hideLabel
				placeholder="value"
				readOnly={setter.busy}
				value={value}
				onChange={next => {
					setValue(next);
					setProblem(null);
				}}
				onKeyDown={event => {
					if (event.key === 'Enter') {
						event.preventDefault();
						void add();
					}
				}}
			/>
			<ButtonAction label="Add" ariaLabel="Save property" size="sm" onClick={() => void add()} />
			{problem ? (
				<p role="alert" className="text-xs text-warning-text">
					{problem}
				</p>
			) : null}
		</>
	);
}

/**
 * The metadata of a task as labelled rows (value, copy, edit, remove) and a trailing "+ Add" chip. Keys sharing a
 * camelCase prefix (2 or more) are folded into one group per prefix, closed until opened; the others are always shown.
 * Editing and adding use the popover of ChipField (the key input has the known keys below it, then the value, Enter
 * adds). Every change runs a page action at once; there is no Save button on the page.
 *
 * @registryCategory composite
 * @registryTags metadata properties key value edit copy group
 */
export function MetaEditor({
	entries,
	setAction,
	removeAction,
	keyParam = 'key',
	valueParam = 'value',
	params,
	keySuggestions,
	readOnly = false,
	emptyText,
	onAction,
	actionPending,
}: MetaEditorProps): React.ReactElement {
	const setter = useAction('MetaEditor', readOnly ? undefined : setAction, onAction, actionPending);
	const remover = useAction('MetaEditor', readOnly ? undefined : removeAction, onAction, actionPending);
	const list = Array.isArray(entries) ? entries : [];
	const [open, setOpen] = useState<Record<string, boolean>>({});

	const remove = async (key: string): Promise<void> => {
		await remover.run({ ...(params ?? {}), [keyParam]: key, [`${keyParam}Key`]: pathKeyOf(key) });
	};

	const canEdit = !readOnly && setAction !== undefined && setAction !== '';
	const canRemove = !readOnly && removeAction !== undefined && removeAction !== '';
	const { loose, groups } = groupMeta(list);

	if (list.length === 0 && !canEdit) {
		return (
			<span data-testid="meta-editor" className="text-sm text-muted">
				{emptyText ?? ''}
			</span>
		);
	}

	return (
		<ChipField
			testId="meta-editor"
			chipTestId="meta-chip"
			chips={[]}
			addLabel="Add property"
			canAdd={canEdit}
			addUnavailableReason={setter.available ? undefined : (setter.unavailableReason ?? 'No page action to run')}
			canRemove={false}
			removeOff
			busy={setter.busy || remover.busy}
			onRemove={() => undefined}
			extra={({ edit }) => {
				const controls: RowControls = {
					canEdit,
					canRemove,
					busy: setter.busy || remover.busy,
					removeOff: !remover.available,
					removeUnavailableReason: remover.unavailableReason,
					onEdit: edit,
					onRemove: key => void remove(key),
				};
				if (list.length === 0) {
					return emptyText ? <span className="text-sm text-muted">{emptyText}</span> : null;
				}
				return (
					<div className="flex w-full min-w-0 flex-col gap-2">
						{loose.length > 0 ? (
							<MetaList entries={loose} prefix={null} ariaLabel="Metadata" controls={controls} />
						) : null}
						{groups.map(group => (
							<Collapsible
								key={group.prefix}
								title={prefixTitle(group.prefix)}
								trailing={<Text text={String(group.entries.length)} tone="muted" size="xs" />}
								padding="none"
								open={open[group.prefix] === true}
								onOpenChange={next => setOpen(current => ({ ...current, [group.prefix]: next }))}
							>
								<MetaList
									entries={group.entries}
									prefix={group.prefix}
									ariaLabel={`${prefixTitle(group.prefix)} metadata`}
									controls={controls}
								/>
							</Collapsible>
						))}
					</div>
				);
			}}
			renderPanel={({ mode, close }) => {
				const base = { setter, params, keyParam, valueParam, close };
				if (mode.kind === 'edit') {
					const entry = list.find(e => e.key === mode.key);
					// Keyed: a click on another row's pencil starts a new draft.
					return entry ? <EditPanel key={entry.key} entry={entry} {...base} /> : null;
				}
				return (
					<AddPanel
						existing={list}
						keySuggestions={Array.isArray(keySuggestions) ? keySuggestions : []}
						onAdded={key => {
							const prefix = keyPrefix(key);
							if (prefix !== null) {
								setOpen(current => ({ ...current, [prefix]: true }));
							}
						}}
						{...base}
					/>
				);
			}}
		/>
	);
}
