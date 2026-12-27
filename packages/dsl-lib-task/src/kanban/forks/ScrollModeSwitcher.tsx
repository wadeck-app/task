/**
 * @fork
 * @upstream none
 * @lacks a large floating two-choice switcher fixed at the bottom centre of the window, for comparing two variants of a page in development
 * @considered SegmentedControl, ButtonAction, Tooltip
 */
import React from 'react';
import { SCROLL_MODES } from '../scrollMode.js';
import type { ScrollMode } from '../scrollMode.js';

const LABELS: Record<ScrollMode, string> = {
	columns: 'A: columns scroll',
	page: 'B: page scrolls',
};

/** Development only (the caller gates it): switches the board between its two scroll modes. */
export function ScrollModeSwitcher({
	mode,
	onChange,
}: {
	mode: ScrollMode;
	onChange: (mode: ScrollMode) => void;
}): React.ReactElement {
	return (
		<div
			role="radiogroup"
			aria-label="Board scroll mode (dev)"
			data-testid="kanban-scroll-switcher"
			className="fixed bottom-6 left-1/2 z-[9990] flex -translate-x-1/2 gap-2 rounded-full border-2 border-border bg-surface p-2 shadow-2xl"
		>
			{SCROLL_MODES.map(value => (
				<button
					key={value}
					type="button"
					role="radio"
					aria-checked={mode === value}
					data-testid={`kanban-scroll-mode-${value}`}
					onClick={() => onChange(value)}
					className={`h-12 whitespace-nowrap rounded-full px-6 text-base font-semibold ${mode === value ? 'bg-[var(--color-primary-solid)] text-white' : 'bg-muted-bg text-content'}`}
				>
					{LABELS[value]}
				</button>
			))}
		</div>
	);
}
