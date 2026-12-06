// task strategy show|check: arguments and printing over the task-service use cases `showStrategy` / `checkStrategy`.
import {
	NO_ALLOW_ENTRY_MESSAGE,
	buildAllowManifest,
	checkStrategy,
	detectBatchAllow,
	listAllowEntries,
	pipeCommand,
	renderGithubTokenGuide,
	showStrategy,
} from '@wadeck-app/task-service';
import type {
	AllowEntriesReport,
	BatchAllowSupport,
	CapabilityRow,
	CheckLine,
	ResolvedProject,
	StrategyCheck,
	StrategyReport,
	StrategyTarget,
} from '@wadeck-app/task-service';

import { STRATEGY_HELP } from '../cli/help.js';
import { errorOutput, failure, jsonResult } from '../cli/output.js';
import type { CommandResult } from '../cli/output.js';

export type StrategySubcommand = 'show' | 'check' | 'allow-entries';

const USAGE: Record<StrategySubcommand, string> = {
	show: 'Usage: task strategy show [-p <project>] [--json]',
	check: 'Usage: task strategy check [-p <project>] [--json]',
	'allow-entries': 'Usage: task strategy allow-entries [-p <project>] [--json]',
};

/** `task strategy` / `task strategy --help` need no project: the dispatcher answers them before resolving one. */
export function isStrategyHelp(rest: readonly string[]): boolean {
	return rest[0] === undefined || rest[0] === '--help' || rest[0] === 'help';
}

/** The guides `task strategy help <topic>` prints. Only github has one: gitlab and remote keep their token table in `strategy --help`. */
const HELP_TOPICS: Record<string, () => string> = {
	github: renderGithubTokenGuide,
};

const TOPIC_LIST = `Topics:\n${Object.keys(HELP_TOPICS)
	.map(topic => `  task strategy help ${topic}    the token of the ${topic} strategy, step by step`)
	.join('\n')}`;

export function strategyHelp(rest: readonly string[] = [], jsonMode = false): CommandResult {
	if (rest[0] !== 'help') return { exitCode: 0, output: STRATEGY_HELP };
	const [, topic, ...extra] = rest;
	if (topic === undefined) return { exitCode: 0, output: TOPIC_LIST };
	const guide = Object.hasOwn(HELP_TOPICS, topic) ? HELP_TOPICS[topic] : undefined;
	if (guide === undefined) {
		return errorOutput(
			jsonMode,
			`unknown help topic: ${topic}`,
			`Valid topics: ${Object.keys(HELP_TOPICS).join(', ')} (task strategy help <topic>)`
		);
	}
	if (extra.length > 0)
		return errorOutput(jsonMode, `unexpected argument: ${extra[0]}`, `Usage: task strategy help ${topic}`);
	return { exitCode: 0, output: guide() };
}

/** The subcommand, or the error to print: checked before any project is looked up, so a typo fails the same in any folder. */
export function parseStrategyInvocation(
	rest: readonly string[],
	jsonMode: boolean
): { sub: StrategySubcommand } | CommandResult {
	const [sub, ...args] = rest;
	if (sub !== 'show' && sub !== 'check' && sub !== 'allow-entries') {
		return errorOutput(
			jsonMode,
			`unknown task strategy subcommand: ${sub}`,
			'Valid subcommands: show, check, allow-entries'
		);
	}
	if (args.length > 0) {
		return errorOutput(jsonMode, `unexpected argument: ${args[0]}`, USAGE[sub]);
	}
	return { sub };
}

const PAD = 11;

function field(label: string, lines: readonly string[]): string[] {
	const [first = '', ...more] = lines;
	return [`${label.padEnd(PAD)}${first}`, ...more.map(line => `${' '.repeat(PAD)}${line}`)];
}

function capabilityTable(rows: readonly CapabilityRow[]): string[] {
	const nameWidth = Math.max(...rows.map(row => row.capability.length));
	const stateWidth = Math.max(...rows.map(row => row.state.length));
	return rows.map(row => `  ${row.capability.padEnd(nameWidth)}  ${row.state.padEnd(stateWidth)}  ${row.detail}`);
}

export function formatReport(report: StrategyReport): string {
	const lines: string[] = [
		...field('Project:', [
			`${report.project.name}${report.project.id === undefined ? '' : ` (${report.project.id})`}`,
		]),
		...field('Strategy:', [
			`${report.type === report.ref ? report.ref : `${report.type} (${report.ref})`}, ${
				report.declared ? `configured in ${report.source}` : 'default: the config has no strategy section'
			}`,
		]),
		...field('Fidelity:', [report.fidelity]),
		...field('Data:', [report.dataDir]),
		...field('Config:', [report.source]),
		...field('Summary:', [report.summary]),
		...field(
			'Fills:',
			report.fills.length === 0
				? ['none']
				: report.fills.map(
						fill => `${fill.capability} via ${fill.technique} (${fill.quality}, fidelity ${fill.fidelity})`
					)
		),
		...field(
			'Tokens:',
			report.tokens.length === 0
				? ['none']
				: report.tokens.map(token =>
						token.source === 'env'
							? `${token.key}: ${token.name} (environment variable, ${token.present === true ? 'set' : 'NOT SET'})`
							: `${token.key}: ${token.name} (file, checked by: task strategy check)`
					)
		),
	];
	if (report.transport !== undefined) {
		const registry = report.transport.fromRegistry ?? [];
		lines.push(
			...field('Transport:', [
				`${report.transport.ref} ${JSON.stringify(report.transport.options)}`,
				report.transport.summary,
				...(registry.length === 0
					? []
					: [
							`${registry.join(' and ')}: from the registry entry of this project (project remote), not from the config file`,
						]),
			])
		);
	}
	// A strategy that holds other strategies: each side, then what the whole offers (the table below) and what each side offers.
	for (const side of report.subStrategies ?? []) {
		const label = `${side.slot.charAt(0).toUpperCase()}${side.slot.slice(1)}:`;
		lines.push(
			...field(label, [
				`${side.type === side.ref ? side.ref : `${side.type} (${side.ref})`}, fidelity ${side.fidelity}`,
				side.summary,
				...side.fills.map(
					fill => `fill ${fill.capability} via ${fill.technique} (${fill.quality}, fidelity ${fill.fidelity})`
				),
			])
		);
	}
	lines.push('', 'Capabilities:', ...capabilityTable(report.capabilities));
	for (const side of report.subStrategies ?? []) {
		lines.push('', `Capabilities of "${side.slot}":`, ...capabilityTable(side.capabilities));
	}
	return lines.join('\n');
}

function plural(count: number, word: string): string {
	return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function formatLines(lines: readonly CheckLine[]): string[] {
	const nameWidth = Math.max(...lines.map(line => line.name.length));
	const statusWidth = Math.max(...lines.map(line => line.status.length));
	return lines.flatMap(line => [
		`  ${line.name.padEnd(nameWidth)}  ${line.status.padEnd(statusWidth)}  ${line.text}`,
		...(line.fix === undefined ? [] : [`  ${' '.repeat(nameWidth)}  ${' '.repeat(statusWidth)}  fix: ${line.fix}`]),
	]);
}

export function formatCheck(target: StrategyTarget, result: StrategyCheck): string {
	const { project } = target;
	const lines = [
		`Strategy check for ${project.name}${project.id === undefined ? '' : ` (${project.id})`}`,
		...formatLines(result.lines),
		'',
		`Result: ${result.ok ? 'ok' : 'FAILED'} (${plural(result.errors, 'error')}, ${plural(result.warnings, 'warning')})`,
	];
	if (result.report !== undefined) lines.push('', 'Capabilities:', ...capabilityTable(result.report.capabilities));
	const allowSet = formatAllowSet(result);
	if (allowSet.length > 0) lines.push('', ...allowSet);
	return lines.join('\n');
}

/**
 * The "Allow set" block that ends `task strategy check` of a machine-transport project: why it works or not (state, cause, who acts and
 * where, the exact commands, what to do after) and what the peer must allow. Nothing for a project without a machine transport.
 */
export function formatAllowSet(result: StrategyCheck): string[] {
	const { allowSet } = result;
	if (allowSet === undefined) return [];
	const lines = [
		`Allow set (peer${allowSet.peers.length === 1 ? '' : 's'}: ${allowSet.peers.join(', ')})`,
		...field('  state:', [result.state]),
		...field('  cause:', [result.cause]),
		...field('  who:', [result.actor]),
		...field(
			'  run:',
			result.fix.length === 0 ? ['nothing to do'] : result.fix.map((command, index) => `${index + 1}. ${command}`)
		),
		...field('  entry:', [
			'what the peer must allow, once per peer (it covers every project of that peer):',
			...allowSet.entries.map(entry => entry.adminCommand),
		]),
		...field('  batch:', batchAllowLines(allowSet.batchAllow, allowSet.batchAllowMessage, allowSet.batchAllowFix)),
	];
	return lines;
}

function batchAllowLines(state: BatchAllowSupport['state'], message?: string, fix?: string): string[] {
	switch (state) {
		case 'available':
			return ['machine batch-allow is installed here: the pipe command above signs the whole set with one card'];
		case 'absent':
			return [
				'machine batch-allow is not installed here (specified, not shipped): use the admin command above',
			];
		case 'unreadable':
			return [
				`could not tell whether machine batch-allow exists: ${message ?? 'the local machine help is unreadable'}`,
				`fix: ${fix ?? 'run machine --help in this terminal'}`,
			];
	}
}

/**
 * `task strategy allow-entries` (text): what the peer(s) must allow, who does it and where, the exact commands, and what to do after.
 * Nothing is contacted here, so whether the peer already allows it is not known: the state says so and points at `task strategy check`.
 */
export function formatAllowEntries(report: AllowEntriesReport, batch?: BatchAllowSupport): string {
	const { project } = report;
	const title = `Allow entries for ${project.name}${project.id === undefined ? '' : ` (${project.id})`}`;
	if (report.entries.length === 0) {
		return [
			title,
			NO_ALLOW_ENTRY_MESSAGE,
			...field('state:', ['not-a-machine-project']),
			...field('cause:', [`the strategy (${report.type}) has no machine transport: no peer is involved`]),
			...field('who:', ['nobody']),
			...field('run:', ['nothing to do']),
		].join('\n');
	}
	const peers = [...new Set(report.entries.map(entry => entry.peer))];
	const pipes = batch?.state === 'available' ? peers.map(peer => pipeCommand(peer, project.name)) : [];
	const commands = [...pipes, ...report.entries.map(entry => entry.adminCommand), 'task strategy check'];
	return [
		title,
		`Peer${peers.length === 1 ? '' : 's'} to allow on: ${peers.join(', ')}`,
		'',
		...field('state:', [
			'unknown here: this command contacts nothing. Whether the peer already allows it is told by task strategy check (needs-allow-entry or ready)',
		]),
		...field('cause:', [
			`a request of this project runs "task serve -p <name> --stdio" on ${peers.join(', ')}, which runs only what its allow list contains`,
		]),
		...field('who:', [`the admin of ${peers.join(', ')}, on the machine that holds its admin key (machine admin allow signs the entry)`]),
		...field(
			'run:',
			commands.map((command, index) => `${index + 1}. ${command}`)
		),
		'',
		'What it allows: the peer runs "task serve -p <name> --stdio" (a task project of that peer, ANY of them: ONE signed entry per peer',
		'covers all its projects) and reads on stdin one JSON request of at most 64k of UTF-8 text. Nothing else.',
		...peers.map(peer => `Check what is allowed with: machine allowed ${peer}`),
		'',
		...field(
			'batch:',
			batch === undefined
				? ['not looked at']
				: batchAllowLines(batch.state, batch.state === 'unreadable' ? batch.message : undefined, batch.state === 'unreadable' ? batch.fix : undefined)
		),
	].join('\n');
}

/** Runs the subcommand on the resolved project. `configDir` is the global task config directory (`--config`). */
export async function runStrategy(
	sub: StrategySubcommand,
	jsonMode: boolean,
	resolved: ResolvedProject,
	configDir: string | undefined,
	taskVersion: string
): Promise<CommandResult> {
	const target: StrategyTarget = {
		storage: resolved.storage,
		project: { id: resolved.id, name: resolved.name, path: resolved.path },
		globalConfigDir: configDir,
	};
	try {
		if (sub === 'allow-entries') {
			const report = listAllowEntries(target);
			if (!jsonMode) return { exitCode: 0, output: formatAllowEntries(report, await detectBatchAllow(target)) };
			// stdout carries ONLY the manifest (it is piped to the consumer); the explanation of an empty one goes to stderr.
			if (report.entries.length === 0) process.stderr.write(`${NO_ALLOW_ENTRY_MESSAGE}\n`);
			return { exitCode: 0, output: JSON.stringify(buildAllowManifest(report.entries, taskVersion), null, 2) };
		}
		if (sub === 'show') {
			const report = showStrategy(target);
			return jsonMode ? jsonResult(report) : { exitCode: 0, output: formatReport(report) };
		}
		// A check the user runs may wait for the owner of another machine to approve a request: what it waits for is said on stderr
		// BEFORE the wait (stdout stays the result, also with --json).
		const result = await checkStrategy({
			...target,
			progress: line => {
				process.stderr.write(`${line}\n`);
			},
		});
		const exitCode = result.ok ? 0 : 1;
		return { exitCode, output: jsonMode ? JSON.stringify(result, null, 2) : formatCheck(target, result) };
	} catch (error) {
		return failure(jsonMode, error);
	}
}
