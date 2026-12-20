// Gives the focus back after a keyboard move redrew the status chips of the columns editor (moving a node in the DOM drops its focus). No markup.

/** Focuses the control labelled `target.label` of the chip of `target.status` (the chip itself when there is none or the control cannot take focus). */
export function focusChipControl(root: HTMLElement, target: { status: string; label: string | null }): void {
	// Compared as attributes, not in a selector: a status name may hold any character.
	const chipElement = Array.from(root.querySelectorAll<HTMLElement>('[data-testid^="columns-editor-chip-"]')).find(
		element => element.getAttribute('data-testid') === `columns-editor-chip-${target.status}`
	);
	const button =
		target.label === null || chipElement === undefined
			? undefined
			: Array.from(chipElement.querySelectorAll('button')).find(
					element => element.getAttribute('aria-label') === target.label
				);
	(button !== undefined && !button.disabled ? button : chipElement)?.focus();
}
