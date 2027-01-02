import { useEffect, useRef, useState } from 'react';

/**
 * How long an open stream must stay down before it is called disconnected. After an action the page reads all its sources
 * again, which opens a new stream (not connected for an instant). Shorter than the 5 s the server makes the browser wait
 * before it reconnects (changeStream.ts), so a real break is still shown.
 */
export const DISCONNECT_GRACE_MS = 2000;

/** The data of a view's `$type: sse` source on a change stream: one line per message of the server. */
export interface ChangeStream {
	lines: string[];
	connected: boolean;
	/** Changes each time the lines are started over (the stream was opened again). */
	generation: number;
}

/** The version a `version` event carries: the plain text, or a JSON string, or a JSON object with `version`. */
export function versionOfEvent(data: string | undefined): string | undefined {
	if (data === undefined || data === '') {
		return undefined;
	}
	try {
		const parsed: unknown = JSON.parse(data);
		if (typeof parsed === 'string') {
			return parsed;
		}
		if (typeof parsed === 'number') {
			return String(parsed);
		}
		if (typeof parsed === 'object' && parsed !== null) {
			const version = (parsed as { version?: unknown }).version;
			return typeof version === 'string' || typeof version === 'number' ? String(version) : undefined;
		}
	} catch {
		// Not JSON: the text itself is the version.
	}
	return data;
}

/** One message of a change stream: the new version, or why the server cannot read it (`{error, hint}`). */
export function readStreamLine(line: string, subject = 'The board'): { version?: string | undefined; problem?: string } {
	try {
		const parsed: unknown = JSON.parse(line);
		if (typeof parsed === 'object' && parsed !== null && 'error' in parsed && typeof parsed.error === 'string') {
			const hint = 'hint' in parsed && typeof parsed.hint === 'string' ? ` ${parsed.hint}` : '';
			return { problem: `${subject} cannot follow the changes: ${parsed.error}.${hint}` };
		}
	} catch {
		// Not JSON: versionOfEvent takes the text itself as the version.
	}
	return { version: versionOfEvent(line) };
}

/** Whether the stream was ever open, and whether it has now been down for the whole grace period. */
export function useStreamGrace(connected: boolean): { wasConnected: boolean; lost: boolean } {
	const wasConnected = useRef(false);
	wasConnected.current ||= connected;
	const [lost, setLost] = useState(false);
	useEffect(() => {
		if (connected) {
			setLost(false);
			return;
		}
		const timer = setTimeout(() => setLost(true), DISCONNECT_GRACE_MS);
		return () => clearTimeout(timer);
	}, [connected]);
	return { wasConnected: wasConnected.current, lost };
}
