// The two scroll modes of the board and the dev switcher that picks one (TASK-54). Logic only: the markup is in forks/.
import { useEffect, useLayoutEffect, useState } from 'react';
import type { RefObject } from 'react';
import { useAbExperiments } from '@wadeck-app/dsl-ui';
import { useRemembered } from '../tree/projectTreeModel.js';

/**
 * `columns` (mode A): the page is fixed, the board takes what is left of the viewport and each column scrolls on its own.
 * `page` (mode B): the page scrolls, the columns grow to their cards and never scroll.
 */
export type ScrollMode = 'columns' | 'page';

export const SCROLL_MODES: readonly ScrollMode[] = ['columns', 'page'];
export const DEFAULT_SCROLL_MODE: ScrollMode = 'page';
export const SCROLL_MODE_STORAGE_KEY = 'task.board.scrollMode';

/** Least space kept under the board in mode A, so the board does not touch the window's bottom edge. */
export const BOTTOM_GAP_PX = 16;
/** Below this height mode A stops shrinking the board: a column would be unusable (the page then scrolls). */
export const MIN_BOARD_HEIGHT_PX = 320;

/**
 * The A/B switcher is a development tool and the HOST decides: it is on only under an `<AbExperiments enabled>` of dsl-ui
 * (the shared A/B dock: development builds of an app, or `app-core-cli dev --ab-tests`). A packaged module is bundled with
 * `NODE_ENV=production` whatever the environment, so a NODE_ENV test inside the module could never be true there. Without
 * an `<AbExperiments>` above (a production shell) it is off.
 */
export function useScrollSwitcherEnabled(): boolean {
	return useAbExperiments()?.enabled === true;
}

/** The remembered mode (an unknown stored value is ignored with a console warning). */
export function useScrollMode(): [ScrollMode, (mode: ScrollMode) => void] {
	const [stored, remember] = useRemembered(SCROLL_MODE_STORAGE_KEY);
	const known = (SCROLL_MODES as readonly string[]).includes(stored);
	useEffect(() => {
		if (stored !== '' && !known) {
			console.warn(
				`[KanbanBoard] the stored scroll mode "${stored}" (${SCROLL_MODE_STORAGE_KEY}) is not one of ${SCROLL_MODES.join(', ')}; using "${DEFAULT_SCROLL_MODE}".`
			);
		}
	}, [stored, known]);
	return [known ? (stored as ScrollMode) : DEFAULT_SCROLL_MODE, remember as (mode: ScrollMode) => void];
}

/**
 * The space the host leaves under the element inside the document: padding, border and margin at the bottom of every
 * ancestor (the shell's content area pads its bottom, and the document would scroll by that much if the board took the
 * whole rest of the window). Read from the styles, not from the document height, which cannot grow back when the window does.
 */
export function spaceBelow(element: HTMLElement): number {
	let total = 0;
	for (let node: HTMLElement | null = element.parentElement; node !== null; node = node.parentElement) {
		const style = window.getComputedStyle(node);
		for (const value of [style.paddingBottom, style.borderBottomWidth, style.marginBottom]) {
			const px = Number.parseFloat(value);
			total += Number.isFinite(px) && px > 0 ? px : 0;
		}
	}
	return total;
}

/**
 * Mode A: the height in pixels the element at `ref` may take so its bottom edge meets the bottom of the viewport; null
 * when `enabled` is false. The host gives no bounded height (its slot is unbounded and the document scrolls), so the board
 * measures its own top and follows the window size.
 */
export function useRemainingHeight(ref: RefObject<HTMLElement | null>, enabled: boolean): number | null {
	const [height, setHeight] = useState<number | null>(null);
	useLayoutEffect(() => {
		const element = ref.current;
		if (!enabled || element === null) {
			setHeight(null);
			return undefined;
		}
		const measure = (): void => {
			const top = element.getBoundingClientRect().top + window.scrollY;
			const below = Math.max(BOTTOM_GAP_PX, spaceBelow(element));
			setHeight(Math.max(MIN_BOARD_HEIGHT_PX, Math.floor(window.innerHeight - top - below)));
		};
		measure();
		window.addEventListener('resize', measure);
		// What sits above the board (notes, toolbar wrap) can change its top without a window resize.
		const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
		if (observer !== null && element.parentElement !== null) {
			observer.observe(element.parentElement);
		}
		return () => {
			window.removeEventListener('resize', measure);
			observer?.disconnect();
		};
	}, [ref, enabled]);
	return height;
}
