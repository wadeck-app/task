/**
 * @fork
 * @upstream none
 * @lacks one label and value row that takes its density and label placement from the PropertyList around it through a context; KeyValueList has no row component
 * @considered KeyValueList, FieldWrapper, Tooltip
 */
import { Tooltip } from '@wadeck-app/dsl-ui';
import React, { useContext } from 'react';
import { PropertyLayoutContext } from '../../../shared/propertyContext.js';
import type { PropertyDensity, PropertyLabelWidth } from '../../../shared/propertyContext.js';

export interface PropertyRowProps {
	/** The name of the property. */
	label: string;
	/** Explains the property; shown as a tooltip on the label. */
	hint?: string;
	/** Inline labels only: `text` (default) lines the label up with a line of text, `control` with the text of a 32 px control (a picker, a chip row). */
	align?: 'text' | 'control';
	/** Label above the value whatever the list says, for a value that needs the whole width (the metadata list). */
	stacked?: boolean;
	/**
	 * The value: any nodes.
	 * @slot tag:layout, tag:display, tag:composite, tag:atomic, tag:form
	 */
	items: React.ReactNode;
}

// @formatter:off
const LABEL_WIDTH: Record<PropertyLabelWidth, string> = {
	narrow: 'w-24',
	normal: 'w-32',
	wide: 'w-40',
};
const ROW_PADDING: Record<PropertyDensity, string> = {
	compact: 'py-0.5 text-sm',
	comfortable: 'py-1 text-sm',
};
// @formatter:on

/**
 * One label / value row of a PropertyList. Takes its density and label placement from the list around it.
 *
 * @registryCategory composite
 * @registryTags property row details
 */
export function PropertyRow({ label, hint, align = 'text', stacked = false, items }: PropertyRowProps): React.ReactElement {
	const { density, labelPlacement, labelWidth, dividers } = useContext(PropertyLayoutContext);
	const inline = !stacked && labelPlacement === 'inline';
	// The width sits on the outer node: the tooltip anchor when there is a hint, else the label itself.
	const widthClass = inline ? LABEL_WIDTH[labelWidth] : '';
	const labelNode = (
		<span
			className={`${hint === undefined ? `shrink-0 ${widthClass} ` : ''}text-xs font-medium tracking-wide text-muted${inline ? ` ${align === 'control' ? 'pt-2' : 'pt-0.5'}` : ''}`}
		>
			{label}
		</span>
	);
	return (
		<div
			data-testid="property-row"
			className={`flex ${inline ? 'flex-row items-start gap-3' : 'flex-col gap-0.5'} ${dividers ? 'py-2 text-sm' : ROW_PADDING[density]}`}
		>
			{hint === undefined ? (
				labelNode
			) : (
				<Tooltip content={hint} className={`shrink-0 ${widthClass}`}>
					{labelNode}
				</Tooltip>
			)}
			<div className="min-w-0 flex-1 text-content">{items}</div>
		</div>
	);
}
