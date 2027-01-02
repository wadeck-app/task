/**
 * @fork
 * @upstream none
 * @lacks a button bound to a named page action through the fork action runner (params, pending state, unavailable reason), or to none so that a container such as a dialog trigger takes the click; ActionButton needs an action, ButtonAction only takes an onClick
 * @considered ActionButton, ButtonAction, IconButton
 */
import { ButtonAction, IconButton } from '@wadeck-app/dsl-ui';
import React from 'react';
import { useAction } from '../../../actions/useAction.js';
import type { ActionHandler } from '../../../actions/useAction.js';
import { ActionPlacementContext } from '../../../shared/actionPlacementContext.js';
import { isIconName, NAMED_ICONS } from '../../../ui/forks/icons.js';
import type { IconName } from '../../../ui/forks/icons.js';
import { ICON_SIZE } from '../../../ui/forks/tokens.js';

export interface ControlButtonProps {
	/** The text of the button (also its accessible name). */
	label: string;
	/** A Lucide icon before the text: `plus`, `trash`, `link`, `unlink`, `sub-task`, `add-sub-task`. */
	icon?: IconName;
	/** `secondary`: a bordered neutral button. `danger`: the same shape in the danger colour (the delete). */
	variant?: 'secondary' | 'danger';
	/** The tooltip. */
	hint?: string;
	/** Name of the `$actions` entry run on click. Without it the button only takes the click of a container (a Dialog trigger). */
	action?: string;
	/**
	 * The `{placeholders}` of the action url (`id`, `projectParam`...).
	 * @resolveDeep
	 */
	params?: Record<string, unknown>;
	disabled?: boolean;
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

/**
 * A dsl-ui button (size md). It is the trigger of a dialog
 * (the click reaches the dialog) or runs a page action.
 *
 * IN SCOPE: one labelled button. OUT OF SCOPE: menus (never a menu for a single entry), forms.
 *
 * @registryCategory atomic
 * @registryTags button control delete danger secondary
 */
export function ControlButton({
	label,
	icon,
	variant = 'secondary',
	hint,
	action,
	params,
	disabled = false,
	onAction,
	actionPending,
}: ControlButtonProps): React.ReactElement {
	const runner = useAction('ControlButton', action, onAction, actionPending);
	const Glyph = isIconName(icon) ? NAMED_ICONS[icon] : null;
	const off = disabled || (action !== undefined && action !== '' && (!runner.available || runner.busy));
	// Where ActionsFrame asks for small buttons, the icon alone: the label stays the accessible name.
	if (React.useContext(ActionPlacementContext)?.buttons === 'icon' && Glyph) {
		return (
			<IconButton
				icon={<Glyph size={ICON_SIZE} aria-hidden="true" />}
				aria-label={label}
				size="icon-sm"
				variant={variant === 'danger' ? 'danger-outline' : 'secondary'}
				tooltip={hint}
				disabled={off}
				disabledReason={runner.unavailableReason}
				onClick={action ? () => void runner.run({ ...(params ?? {}) }) : undefined}
			/>
		);
	}
	return (
		<ButtonAction
			label={label}
			variant={variant === 'danger' ? 'danger-outline' : 'secondary'}
			size="md"
			icon={Glyph ? <Glyph size={ICON_SIZE} aria-hidden="true" /> : undefined}
			disabled={off}
			tooltip={hint}
			disabledReason={runner.unavailableReason}
			onClick={action ? () => void runner.run({ ...(params ?? {}) }) : undefined}
		/>
	);
}
