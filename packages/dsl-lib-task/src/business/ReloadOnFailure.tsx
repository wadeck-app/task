import { useEffect, useRef } from 'react';
import type React from 'react';
import { useAction } from '../actions/useAction.js';
import type { ActionHandler } from '../actions/useAction.js';

export interface ReloadOnFailureProps {
	/** The failure of the watched action (`$ctx.$actionError.<name>`); empty while it has none. */
	failure?: string;
	/** Name of the `$actions` entry run on a failure: one without a request and with `reloadSources: true`. */
	action: string;
	/**
	 * Runs an action of the page's `$actions`. Defaults to the page's `ctx.onAction`.
	 * @ctxDefault
	 */
	onAction?: ActionHandler;
}

/**
 * Reads the data of the page again when a watched action is refused: the page reloads its sources only after a success, and a
 * refusal often means that what it shows is out of date (a task claimed by someone else meanwhile). Draws nothing.
 *
 * IN SCOPE: one reload per failure. OUT OF SCOPE: showing the failure (a Notice of the view).
 *
 * @registryCategory composite
 * @registryTags reload refresh error
 */
export function ReloadOnFailure({ failure, action, onAction }: ReloadOnFailureProps): React.ReactElement | null {
	const { run } = useAction('ReloadOnFailure', action, onAction, undefined);
	// `run` changes on every render; only a new failure may start a reload, or the page would loop.
	const latestRun = useRef(run);
	latestRun.current = run;
	useEffect(() => {
		if (failure) void latestRun.current({});
	}, [failure]);
	return null;
}
