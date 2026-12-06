// `task strategy allow-entries`: what the peer of a remote project must allow before a request can run there. Pure local computation from
// the config (and the registry `remote` of the project): nothing is contacted, nothing runs, no peer is woken.
import { loadProjectSetup } from './projectConfig.js';
import type { TransportAllowEntry } from './plugins/kinds.js';
import type { StrategyTarget } from './strategyReport.js';

/** What `task strategy allow-entries` knows about a project: the entries of its transport (none when nothing must be allowed). */
export interface AllowEntriesReport {
	project: StrategyTarget['project'];
	/** The strategy type and the transport (when there is one), to say in the message why there is nothing to allow. */
	type: string;
	transport?: string;
	/** One per peer; empty: this project's strategy needs no machine allow entry. */
	entries: TransportAllowEntry[];
}

/** The message printed (text mode) / written to stderr (--json) when there is nothing to allow. */
export const NO_ALLOW_ENTRY_MESSAGE = "this project's strategy needs no machine allow entry";

export function listAllowEntries(target: StrategyTarget): AllowEntriesReport {
	const { strategy } = loadProjectSetup(target.storage, {
		globalConfigDir: target.globalConfigDir,
		registry: target.registry,
		...(target.ownLayer === undefined ? {} : { ownLayer: target.ownLayer }),
	});
	const transport = strategy.transport;
	return {
		project: target.project,
		type: strategy.type,
		...(transport === undefined ? {} : { transport: transport.ref }),
		entries: transport?.plugin.allowEntries?.(transport.options) ?? [],
	};
}

/**
 * The manifest of the entries, in the format machine publishes (spec allow-set-request.md, version 1; consumed by
 * `machine batch-allow <peer> --manifest -`, not shipped yet). THE ONE place that knows this shape: when machine changes it, change this
 * function and its test, nothing else. Strict on the consumer's side (an unknown key is refused; at most 64 KiB, 50 entries, 512
 * characters a text). It names no peer: the peer is the argument of the consuming command, so the document is the same for every peer.
 * Entries with the same (shell, text) are one entry.
 */
export interface AllowManifest {
	v: 1;
	name: string;
	tool: string;
	entries: Array<{
		id: string;
		shell: string;
		text: string;
		why: string;
		for: 'permanent';
		stdin: { format: string; chars: string[]; max: string };
	}>;
}

export function buildAllowManifest(entries: readonly TransportAllowEntry[], taskVersion: string): AllowManifest {
	const seen = new Set<string>();
	const unique = entries.filter(entry => {
		const key = `${entry.shell}\u0000${entry.text}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
	return {
		v: 1,
		name: 'task remote',
		tool: `task ${taskVersion}`,
		entries: unique.map(entry => ({
			id: 'task-serve',
			shell: entry.shell,
			text: entry.text,
			why: entry.why,
			for: 'permanent',
			stdin: { format: entry.stdin.format, chars: [...entry.stdin.chars], max: entry.stdin.max },
		})),
	};
}
