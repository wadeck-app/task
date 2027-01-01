// task storage show|check: arguments and printing over the task-service use cases `showStorage` / `checkStorage`.
import { checkStorage, renderGithubTokenGuide, showStorage } from '@wadeck-app/task-service';
import type {
	CapabilityRow,
	CheckLine,
	ResolvedProject,
	StorageCheck,
	StorageReport,
	StorageTarget,
} from '@wadeck-app/task-service';

import { STORAGE_HELP } from '../../cli/parsing/help.js';
import { errorOutput, failure, jsonResult } from '../../cli/io/output.js';
import type { CommandResult } from '../../cli/io/output.js';
import { actorSetupLine } from '../install/actorSetup.js';

export type StorageSubcommand = 'show' | 'check';

const USAGE: Record<StorageSubcommand, string> = {
	show: 'Usage: task storage show [-p <project>] [--json]',
	check: 'Usage: task storage check [-p <project>] [--json]',
};

/** `task storage` / `task storage --help` need no project: the dispatcher answers them before resolving one. */
export function isStorageHelp(rest: readonly string[]): boolean {
	return rest[0] === undefined || rest[0] === '--help' || rest[0] === 'help';
}

/** The guides `task storage help <topic>` prints. Only github has one: gitlab keeps their token table in `storage --help`. */
const HELP_TOPICS: Record<string, () => string> = {
	github: renderGithubTokenGuide,
};

const TOPIC_LIST = `Topics:\n${Object.keys(HELP_TOPICS)
	.map(topic => `  task storage help ${topic}    the token of the ${topic} storage, step by step`)
	.join('\n')}`;

export function storageHelp(rest: readonly string[] = [], jsonMode = false): CommandResult {
	if (rest[0] !== 'help') return { exitCode: 0, output: STORAGE_HELP };
	const [, topic, ...extra] = rest;
	if (topic === undefined) return { exitCode: 0, output: TOPIC_LIST };
	const guide = Object.hasOwn(HELP_TOPICS, topic) ? HELP_TOPICS[topic] : undefined;
	if (guide === undefined) {
		return errorOutput(
			jsonMode,
			`unknown help topic: ${topic}`,
			`Valid topics: ${Object.keys(HELP_TOPICS).join(', ')} (task storage help <topic>)`
		);
	}
	if (extra.length > 0)
		return errorOutput(jsonMode, `unexpected argument: ${extra[0]}`, `Usage: task storage help ${topic}`);
	return { exitCode: 0, output: guide() };
}

/** The subcommand, or the error to print: checked before any project is looked up, so a typo fails the same in any folder. */
export function parseStorageInvocation(
	rest: readonly string[],
	jsonMode: boolean
): { sub: StorageSubcommand } | CommandResult {
	const [sub, ...args] = rest;
	if (sub !== 'show' && sub !== 'check') {
		return errorOutput(jsonMode, `unknown task storage subcommand: ${sub}`, 'Valid subcommands: show, check');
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

export function formatReport(report: StorageReport): string {
	const lines: string[] = [
		...field('Project:', [
			`${report.project.name}${report.project.id === undefined ? '' : ` (${report.project.id})`}`,
		]),
		...field('Storage:', [
			`${report.type === report.ref ? report.ref : `${report.type} (${report.ref})`}, ${
				report.declared ? `configured in ${report.source}` : 'default: the config has no storage section'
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
							: `${token.key}: ${token.name} (file, checked by: task storage check)`
					)
		),
	];
	// A storage that holds other storages: each side, then what the whole offers (the table below) and what each side offers.
	for (const side of report.subStorages ?? []) {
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
	for (const side of report.subStorages ?? []) {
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

export function formatCheck(target: StorageTarget, result: StorageCheck): string {
	const { project } = target;
	const lines = [
		`Storage check for ${project.name}${project.id === undefined ? '' : ` (${project.id})`}`,
		...formatLines(result.lines),
		'',
		`Result: ${result.ok ? 'ok' : 'FAILED'} (${plural(result.errors, 'error')}, ${plural(result.warnings, 'warning')})`,
	];
	if (result.report !== undefined) lines.push('', 'Capabilities:', ...capabilityTable(result.report.capabilities));
	return lines.join('\n');
}

/** A distributed project also needs the actor defined on each machine. */
function withActorSetup(result: StorageCheck): StorageCheck {
	if (result.report?.type !== 'allowlist-distribute') return result;
	const line = actorSetupLine();
	return {
		...result,
		warnings: result.warnings + (line.status === 'warn' ? 1 : 0),
		lines: [...result.lines, line],
	};
}

/** Runs the subcommand on the resolved project. `configDir` is the global task config directory (`--config`). */
export async function runStorage(
	sub: StorageSubcommand,
	jsonMode: boolean,
	resolved: ResolvedProject,
	configDir: string | undefined
): Promise<CommandResult> {
	const target: StorageTarget = {
		storage: resolved.storage,
		project: { id: resolved.id, name: resolved.name, path: resolved.path },
		globalConfigDir: configDir,
	};
	try {
		if (sub === 'show') {
			const report = showStorage(target);
			return jsonMode ? jsonResult(report) : { exitCode: 0, output: formatReport(report) };
		}
		const result = withActorSetup(await checkStorage(target));
		const exitCode = result.ok ? 0 : 1;
		return { exitCode, output: jsonMode ? JSON.stringify(result, null, 2) : formatCheck(target, result) };
	} catch (error) {
		return failure(jsonMode, error);
	}
}
