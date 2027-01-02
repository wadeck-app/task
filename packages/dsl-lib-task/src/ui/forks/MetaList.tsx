/**
 * @fork
 * @upstream none
 * @lacks a metadata list with the label and the controls above a full-width value; the two columns of KeyValueList leave about one character to the value at 390 px (long labels take the width, not configurable)
 * @considered KeyValueList, VerticalStack, HorizontalStack, Text, CopyButton, ButtonAction
 */
import React from 'react';
import { Pencil, X } from 'lucide-react';
import { ButtonAction, CopyButton, HorizontalStack, Text, VerticalStack } from '@wadeck-app/dsl-ui';
import { metaLabel } from '../../shared/metaGroups.js';
import type { MetaEntry } from '../../shared/metaGroups.js';
import { ICON_SIZE } from './tokens.js';

export interface RowControls {
	canEdit: boolean;
	canRemove: boolean;
	busy: boolean;
	removeOff: boolean;
	removeUnavailableReason: string | null | undefined;
	onEdit: (key: string) => void;
	onRemove: (key: string) => void;
}

/** One key: its label and controls, then its value (cut when too long, whole in its tooltip and in the clipboard). */
function Row({ entry, label, controls }: { entry: MetaEntry; label: string; controls: RowControls }) {
	const empty = entry.value === '';
	return (
		<VerticalStack as="li" gap="gap-0" data-testid="meta-row">
			<HorizontalStack gap="gap-2" itemSizes={['flex']}>
				<Text text={label} size="sm" tone="muted" truncate data={{ kind: 'meta-label' }} />
				{empty ? null : (
					<CopyButton text={entry.value} label={`Copy value of ${entry.key}`} iconOnly size="xs" />
				)}
				{controls.canEdit ? (
					<ButtonAction
						label={`Edit value of ${entry.key}`}
						icon={<Pencil size={ICON_SIZE} aria-hidden="true" />}
						iconOnly
						variant="ghost"
						size="xs"
						disabled={controls.busy}
						disabledReason={controls.busy ? 'Saving' : undefined}
						onClick={() => controls.onEdit(entry.key)}
					/>
				) : null}
				{controls.canRemove ? (
					<ButtonAction
						label={`Remove ${entry.key}`}
						icon={<X size={ICON_SIZE} aria-hidden="true" />}
						iconOnly
						variant="ghost"
						size="xs"
						disabled={controls.removeOff || controls.busy}
						disabledReason={controls.removeUnavailableReason ?? (controls.busy ? 'Saving' : undefined)}
						onClick={() => controls.onRemove(entry.key)}
					/>
				) : null}
			</HorizontalStack>
			<Text
				text={empty ? 'empty' : entry.value}
				size="sm"
				mono={!empty}
				tone={empty ? 'muted' : 'default'}
				truncate
			/>
		</VerticalStack>
	);
}

/** One labelled row per key; `prefix` is the group whose word the labels leave out. */
export function MetaList({
	entries,
	prefix,
	ariaLabel,
	controls,
}: {
	entries: MetaEntry[];
	prefix: string | null;
	ariaLabel: string;
	controls: RowControls;
}): React.ReactElement {
	return (
		<VerticalStack as="ul" gap="gap-2" ariaLabel={ariaLabel}>
			{entries.map(entry => (
				<Row key={entry.key} entry={entry} label={metaLabel(entry.key, prefix)} controls={controls} />
			))}
		</VerticalStack>
	);
}
