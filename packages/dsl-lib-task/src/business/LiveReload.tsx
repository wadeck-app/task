import React, { useEffect, useRef, useState } from 'react';
import { Notice } from '@wadeck-app/dsl-ui';
import { problemClause } from '../actions/problems.js';
import { missingPropText } from '../shared/authoring.js';
import { readStreamLine, useStreamGrace } from '../shared/streamLink.js';
import type { ChangeStream } from '../shared/streamLink.js';

/** How long a reload may take before the page is called out of date. */
export const RELOAD_TIMEOUT_MS = 30_000;

const BIND_FIX =
	'This page will not follow changes. Bind `onRefresh: $ctx.$refresh` on the component; see tasks-page.yaml.';

export interface LiveReloadProps {
	/** The project the page shows; empty or absent: nothing to follow, nothing is drawn. */
	projectParam?: string;
	/** Names of the `$sources` of the page to read again after a change. */
	sources: string[];
	/** The view's `$type: sse` source on GET /events. */
	events?: ChangeStream;
	/** The failure of that source (`$sourceErrors.<name>`). */
	failure?: { message?: string };
	/** The page's source reload (`$ctx.$refresh`). */
	onRefresh?: (source: string) => Promise<unknown>;
}

/**
 * Keeps a page current: reads its sources again each time the version of the change stream moves, and says so whenever the
 * page cannot follow. Draws nothing while it follows.
 *
 * IN SCOPE: reloading sources, the "may be out of date" message. OUT OF SCOPE: the data itself, the load errors of the sources.
 *
 * @registryCategory composite
 * @registryTags reload refresh live stream
 */
export function LiveReload({ projectParam, sources, events, failure, onRefresh }: LiveReloadProps): React.ReactElement | null {
	const project = projectParam ?? '';
	const lastLine = events?.lines[events.lines.length - 1];
	const message = lastLine === undefined ? undefined : readStreamLine(lastLine, 'This page');
	const [reloadProblem, setReloadProblem] = useState<string | null>(null);
	// What the page was last read for (project and version): null = to read at the next version.
	const readFor = useRef<string | null>(null);
	const latest = useRef(0);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

	useEffect(() => () => clearTimeout(timer.current), []);

	const reload = (): void => {
		if (onRefresh === undefined) {
			setReloadProblem(missingPropText('LiveReload', 'onRefresh', BIND_FIX));
			return;
		}
		const mine = ++latest.current;
		clearTimeout(timer.current);
		timer.current = setTimeout(
			() =>
				setReloadProblem(
					`This page changed elsewhere and the new data did not arrive within ${RELOAD_TIMEOUT_MS / 1000} s: what is shown may be out of date. Reload the page.`
				),
			RELOAD_TIMEOUT_MS
		);
		Promise.all((Array.isArray(sources) ? sources : []).map(source => onRefresh(source))).then(
			() => {
				if (mine !== latest.current) return;
				clearTimeout(timer.current);
				setReloadProblem(null);
			},
			(error: unknown) => {
				if (mine !== latest.current) return;
				clearTimeout(timer.current);
				readFor.current = null;
				setReloadProblem(
					`This page could not be read again after a change: ${problemClause(error)}. What is shown may be out of date. Reload the page.`
				);
			}
		);
	};

	useEffect(() => {
		if (project === '' || message?.version === undefined) return;
		const key = `${project}\n${message.version}`;
		if (key === readFor.current) return;
		readFor.current = key;
		reload();
		// A message is a new line or a new stream; `reload` changes at every render.
	}, [project, events?.lines.length, events?.generation, lastLine]);

	const connected = events?.connected === true;
	const { lost } = useStreamGrace(connected);

	if (project === '') return null;
	let text: string | null = reloadProblem;
	if (failure !== undefined) {
		text = `This page cannot follow changes live (${failure.message ?? 'the change stream failed'}), so it may be out of date: reload it to see changes. If app-core is older than 2026.12.29-590, run app-core-cli update, then restart it.`;
	} else if (message?.problem !== undefined) {
		text = `${message.problem} What is shown may be out of date.`;
	} else if (!connected && lost) {
		text =
			'Live updates are off (no connection to app-core): what is shown may be out of date. It reconnects by itself; if this stays, check that app-core is running and reload the page.';
	}
	return text === null ? null : <Notice label={text} variant="warning" />;
}
