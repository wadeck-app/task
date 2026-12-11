// `task strategy check`: why the project's requests to another machine work or not, in the words an AGENT can act on (state, cause, who
// acts and where, the exact commands), and the allow set to offer. Derived from the lines the backend check produced (the machine
// transport attaches an AccessAdvice to its failures) and from the local help of the machine CLI: it contacts nothing itself.
import type { AccessAdvice, BatchAllowSupport, CheckLine, TransportAllowEntry } from '../plugins/kinds.js';
import type { ResolvedStrategy } from './strategyResolve.js';

/** What to sign on the peer(s) and how, as `task strategy check --json` carries it (`allowSet`). */
export interface AllowSetInfo {
	peers: string[];
	entries: Array<Pick<TransportAllowEntry, 'peer' | 'shell' | 'text' | 'adminCommand'>>;
	/** Whether the machine CLI of THIS computer has `batch-allow` (read once from its local help). */
	batchAllow: BatchAllowSupport['state'];
	/** Only for `unreadable`: why the help could not be read, and the fix. */
	batchAllowMessage?: string;
	batchAllowFix?: string;
	/** One per peer, listed only when `batchAllow` is `available`. */
	pipeCommands: string[];
}

/** The stable keys of `task strategy check --json` next to the existing ones. */
export interface AccessSummary extends AccessAdvice {
	/** Present only for a project whose transport needs an allow entry on its peer. */
	allowSet?: AllowSetInfo;
}

function quoted(name: string): string {
	return /^[\w.-]+$/.test(name) ? name : `"${name.replaceAll('"', '\\"')}"`;
}

/** The one-go submission of the manifest of this project to a peer (a working command only when `batch-allow` exists). */
export function pipeCommand(peer: string, project: string): string {
	return `task strategy allow-entries -p ${quoted(project)} --json | machine batch-allow ${peer} --manifest -`;
}

const NOT_A_MACHINE_PROJECT = (type: string): AccessSummary => ({
	state: 'not-a-machine-project',
	cause: `this project's strategy (${type}) has no machine transport: no allow entry on another machine is involved`,
	actor: 'nobody',
	fix: [],
});

/** The first line the backend check marked with its advice. */
function adviceOfLines(lines: readonly CheckLine[]): AccessAdvice | undefined {
	return lines.find(line => line.access !== undefined)?.access;
}

/**
 * The access summary of a check. `backendChecked` false: the backend was not asked, so nothing is known about the peer. Never throws and
 * never contacts a peer (the only thing read is the local help of the machine CLI, through the plugin).
 */
export async function summarizeAccess(
	strategy: ResolvedStrategy,
	lines: readonly CheckLine[],
	project: { name: string },
	backendChecked: boolean
): Promise<AccessSummary> {
	const transport = strategy.transport;
	let entries: ReturnType<NonNullable<NonNullable<typeof transport>['plugin']['allowEntries']>> | undefined;
	try {
		entries = transport?.plugin.allowEntries?.(transport.options);
	} catch (error) {
		// a transport that cannot compute its entries is a configuration error: said, never read as "no machine involved"
		return {
			state: 'unknown',
			cause: `the allow entries of the ${strategy.type} transport cannot be computed: ${error instanceof Error ? error.message : String(error)}`,
			actor: 'the user of this computer',
			fix: ['task strategy show', 'task strategy check'],
		};
	}
	if (transport === undefined || entries === undefined) return NOT_A_MACHINE_PROJECT(strategy.type);
	const peers = [...new Set(entries.map(entry => entry.peer))];

	let batch: BatchAllowSupport;
	try {
		batch = (await transport.plugin.batchAllowSupport?.()) ?? { state: 'absent' };
	} catch (error) {
		batch = {
			state: 'unreadable',
			message: error instanceof Error ? error.message : String(error),
			fix: 'Run `machine --help` in this terminal and fix what it reports',
		};
	}
	const pipes = batch.state === 'available' ? peers.map(peer => pipeCommand(peer, project.name)) : [];
	const allowSet: AllowSetInfo = {
		peers,
		entries: entries.map(({ peer, shell, text, adminCommand }) => ({ peer, shell, text, adminCommand })),
		batchAllow: batch.state,
		...(batch.state === 'unreadable' ? { batchAllowMessage: batch.message, batchAllowFix: batch.fix } : {}),
		pipeCommands: pipes,
	};

	const advice = ((): AccessAdvice => {
		if (!backendChecked) {
			return {
				state: 'unknown',
				cause: 'this run does not ask the peer (a dry run): nothing is known about what it allows',
				actor: 'nobody',
				fix: ['task strategy check'],
			};
		}
		const found = adviceOfLines(lines);
		if (found !== undefined) return found;
		const backendFailure = lines.find(
			line => line.status === 'error' && (line.name === 'backend' || line.name === 'reachable')
		);
		if (backendFailure !== undefined) {
			return {
				state: 'unknown',
				cause: `the check could not reach the peer and task cannot tell why: ${backendFailure.text}`,
				actor: 'the user of this computer',
				fix: [...(backendFailure.fix === undefined ? [] : [backendFailure.fix]), 'task cli logs', 'task strategy check'],
			};
		}
		// A failed check without any peer-access verdict (the project missing there, other statuses, a protocol or security error) is not
		// "ready": an agent reading the state would stop while the result says FAILED.
		const otherErrors = lines.filter(line => line.status === 'error');
		if (otherErrors.length > 0) {
			return {
				state: 'unknown',
				cause: `the peer answered but the check failed on something other than its allow list: ${otherErrors.map(line => `${line.name}: ${line.text}`).join('; ')}`,
				actor: 'the user of this computer',
				fix: [...otherErrors.flatMap(line => (line.fix === undefined ? [] : [line.fix])), 'task strategy check'],
			};
		}
		return {
			state: 'ready',
			cause: `${peers.join(', ')} answered: its allow list lets \`task serve\` run with this input`,
			actor: 'nobody',
			fix: [],
		};
	})();

	// With `machine batch-allow` here, one card signs the whole set: offered first, the admin line stays as the other way.
	// When an existing entry must be withdrawn first (a `--remove` step), the pipe comes after it: submitting a new entry beside the faulty one would not help.
	const withdrawFirst = advice.fix.some(step => step.includes('--remove'));
	const fix =
		advice.state === 'needs-allow-entry' && pipes.length > 0
			? withdrawFirst
				? [...advice.fix, ...pipes]
				: [...pipes, ...advice.fix]
			: advice.fix;
	return { ...advice, fix, allowSet };
}

export { NOT_A_MACHINE_PROJECT };
