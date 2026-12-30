import * as yaml from 'js-yaml';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { LEASE_MS_MAX } from './taskFields.js';

/**
 * A status entry in a project config.yml: either a bare name, or an object carrying
 * `terminal` (hidden from `task list` by default, e.g. "done") and/or `default`
 * (the status assigned to newly created tasks). `outcome` says how a terminal status ended: `positive` (the default, e.g.
 * "done") or `negative` (e.g. "rejected"); it is valid on terminal statuses only. Both outcomes close the task and unblock
 * what it blocks.
 */
export type TaskStatusEntry = string | { name: string; terminal?: boolean; default?: boolean; outcome?: StatusOutcome };

export type StatusOutcome = 'positive' | 'negative';

/**
 * What is wrong with the `outcome` of a status entry, as a sentence without the file (the caller names it), or undefined.
 * An outcome belongs to terminal statuses only, and is `positive` or `negative`.
 */
export function statusOutcomeProblem(entry: TaskStatusEntry): string | undefined {
	if (typeof entry === 'string' || entry.outcome === undefined) return undefined;
	if (entry.outcome !== 'positive' && entry.outcome !== 'negative') {
		return `"outcome" of status "${entry.name}" must be "positive" or "negative", found ${JSON.stringify(entry.outcome)}`;
	}
	if (entry.terminal !== true) {
		return `"outcome" on status "${entry.name}" is only valid on a terminal status: add "terminal: true" to it or remove "outcome"`;
	}
	return undefined;
}

export interface TaskGlobalConfig {
	defaults?: {
		priority?: string;
		leaseMinutes?: number;
	};
}

/**
 * How the cards of a board column are ordered; `status`, `priority`, `assignee` and `type` also form visual groups. `oldest` / `newest` are by
 * creation; `longest` / `shortest` by the time spent in the CURRENT status (from `statusSince`: the earliest entry first for `longest`).
 * Absent = today's order.
 */
export const BOARD_COLUMN_SORTS = [
	'status',
	'priority',
	'assignee',
	'type',
	'oldest',
	'newest',
	'longest',
	'shortest',
] as const;
export type BoardColumnSort = (typeof BOARD_COLUMN_SORTS)[number];

/** The group styles an earlier version offered (D23). Only the pill is left (D24): a config that still holds one is accepted and the value ignored. */
export const BOARD_GROUP_STYLES = ['label', 'bar', 'gap', 'tint', 'border', 'boxed', 'pill', 'divider'] as const;
export type BoardGroupStyle = (typeof BOARD_GROUP_STYLES)[number];

/** One column of the Kanban board: a name, the statuses whose tasks it shows and, optionally, how its cards are ordered and grouped. */
export interface BoardColumnConfig {
	name: string;
	statuses: string[];
	sort?: BoardColumnSort;
}

/** How long a task stays on the board after it entered a terminal status; absent = always shown. */
export const BOARD_FINISHED_FOR = ['1h', '4h', '8h', '1d', '2d', '7d', '14d'] as const;
export type BoardFinishedFor = (typeof BOARD_FINISHED_FOR)[number];

/**
 * What a card of the board can show (decision D24): only what the index carries, so the board stays one read. `style` is how it is
 * drawn: `BOARD_CARD_FIELDS[field]` lists the valid ones (the first is the default); a field with none has no `style`.
 */
export const BOARD_CARD_FIELDS = {
	id: [],
	priority: ['pill', 'text', 'dot'],
	assignee: ['text', 'initials'],
	status: ['auto', 'pill', 'dot'],
	created: [],
	statusSince: [],
	parent: [],
	claimedBy: [],
} as const satisfies Record<string, readonly string[]>;
export type BoardCardField = keyof typeof BOARD_CARD_FIELDS;
export const BOARD_CARD_TITLE_LINES = [1, 2, 3] as const;

/** One field of a card, in the order shown; `style` absent = the default style of the field. */
export interface BoardCardFieldConfig {
	field: BoardCardField;
	style?: string;
}

/** The layout of the cards of the board; absent = today's card (id, title, priority, assignee, status in a grouped column). */
export interface BoardCardConfig {
	titleLines?: 1 | 2 | 3;
	fields?: BoardCardFieldConfig[];
}

/** The `board` key of config.yml (validated by task-service). Absent = one column per status. */
export interface BoardConfig {
	columns: BoardColumnConfig[];
	finishedFor?: BoardFinishedFor;
	card?: BoardCardConfig;
}

export interface TaskProjectConfig {
	/** How the board groups the statuses; read as is here, validated by task-service. */
	board?: BoardConfig;
	statuses?: TaskStatusEntry[];
	types?: string[];
	fields?: Array<{ name: string; type: string; required?: boolean }>;
	/** The priorities the project allows, highest first. Absent = {@link DEFAULT_PRIORITIES}. */
	priorities?: string[];
	defaults?: {
		priority?: string;
		/** Length of a claim lease when the caller gives none (1..10080). */
		leaseMinutes?: number;
	};
}

export interface TaskResolvedConfig {
	statuses: string[];
	/** Status assigned to newly created tasks (explicit `default: true` entry, else the first status). */
	defaultStatus: string;
	/** Statuses hidden from `task list` unless `--all` is passed (e.g. "done"). */
	terminalStatuses: string[];
	/** The terminal statuses that end badly (`outcome: negative`, e.g. "rejected"); a subset of `terminalStatuses`. They still unblock. */
	negativeStatuses: string[];
	/** Valid task types. Empty array means no validation (any string accepted). */
	types: string[];
	/** The valid priorities, highest first (the order of the list is the order of importance). */
	priorities: string[];
	/** The board layout of the project; absent = one column per status. Validated against the statuses by task-service. */
	board?: BoardConfig;
	defaults: {
		/** The priority a task without one has; one of `priorities` (checked by task-service when it reads a project). */
		priority: string;
		/** Default lease of a claim, in minutes. */
		leaseMinutes: number;
	};
}

/** The priorities of a project that lists none, highest first. */
export const DEFAULT_PRIORITIES: readonly string[] = Object.freeze(['urgent', 'high', 'medium', 'low']);
/** The lease of a claim when neither the caller nor the config says. */
export const DEFAULT_LEASE_MINUTES = 30;
/** The longest lease a config or a caller may ask for: one week. */
export const MAX_LEASE_MINUTES = LEASE_MS_MAX / 60_000;

const DEFAULT_STATUSES: TaskStatusEntry[] = ['backlog', 'in-progress', 'done'];
const DEFAULT_PRIORITY = 'medium';

/** Parses a config file: absent or empty is undefined; invalid YAML and a top level that is not a mapping throw, naming the file. */
function loadYamlFile<T>(filePath: string): T | undefined {
	if (!fs.existsSync(filePath)) return undefined;
	return parseYamlText<T>(fs.readFileSync(filePath, 'utf8'), filePath);
}

/** Parses the text of a config file called `filePath` in the errors: empty is undefined; invalid YAML or a top level that is not a mapping throw. */
function parseYamlText<T>(raw: string, filePath: string): T | undefined {
	let parsed: unknown;
	try {
		parsed = yaml.load(raw);
	} catch (error) {
		throw new Error(
			`config file ${filePath} is not valid YAML: ${error instanceof Error ? error.message : String(error)}`
		);
	}
	if (parsed === undefined || parsed === null) return undefined;
	if (typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new Error(
			`config file ${filePath} must hold a mapping of keys (statuses, types, ...), found ${Array.isArray(parsed) ? 'a list' : typeof parsed}`
		);
	}
	return parsed as T;
}

/**
 * Resolves the raw `statuses` entries from config.yml into plain names plus the
 * derived default/terminal statuses. At most one entry may be marked `default: true`;
 * when none is, the first entry in the list is the implicit default.
 */
function resolveStatuses(
	entries: TaskStatusEntry[],
	source: string
): {
	statuses: string[];
	defaultStatus: string;
	terminalStatuses: string[];
	negativeStatuses: string[];
} {
	if (entries.length === 0) {
		throw new Error(`"statuses" in ${source} must list at least one status.`);
	}
	for (const entry of entries) {
		const problem = statusOutcomeProblem(entry);
		if (problem !== undefined) throw new Error(`${source}: ${problem}.`);
	}

	const normalized = entries.map(entry =>
		typeof entry === 'string'
			? { name: entry, terminal: false, default: false, negative: false }
			: {
					name: entry.name,
					terminal: entry.terminal ?? false,
					default: entry.default ?? false,
					negative: entry.outcome === 'negative',
				}
	);

	const defaultEntries = normalized.filter(e => e.default);
	if (defaultEntries.length > 1) {
		throw new Error(
			`Multiple statuses marked "default: true" in ${source}: ${defaultEntries.map(e => e.name).join(', ')}. Only one status can be the default.`
		);
	}

	return {
		statuses: normalized.map(e => e.name),
		defaultStatus: defaultEntries[0]?.name ?? normalized[0]!.name,
		terminalStatuses: normalized.filter(e => e.terminal).map(e => e.name),
		negativeStatuses: normalized.filter(e => e.negative).map(e => e.name),
	};
}

/**
 * The default priority of a project. A value a PROJECT layer wrote is kept as is (task-service refuses it when it is not in the
 * list, naming the file). Otherwise: the global value when it is in the list, else `medium` when it is, else the LAST entry
 * (the lowest priority). So a global default outside a project's list is ignored, never an error.
 */
function resolveDefaultPriority(
	fromProject: string | undefined,
	fromGlobal: string | undefined,
	priorities: readonly string[]
): string {
	if (fromProject !== undefined) return fromProject;
	if (fromGlobal !== undefined && priorities.includes(fromGlobal)) return fromGlobal;
	if (priorities.includes(DEFAULT_PRIORITY)) return DEFAULT_PRIORITY;
	return priorities[priorities.length - 1] ?? DEFAULT_PRIORITY;
}

/** The former name of the `storage` section of config.yml: still read, never written. */
export const LEGACY_STORAGE_KEY = 'strategy';

/** The same values with the old key renamed in place. A file holding both keys is left as is: task-service refuses it. */
export function renameLegacyStorageKey<T extends object>(values: T): T {
	if (!(LEGACY_STORAGE_KEY in values) || 'storage' in values) return values;
	return Object.fromEntries(
		Object.entries(values).map(([key, value]) => [key === LEGACY_STORAGE_KEY ? 'storage' : key, value])
	) as T;
}

export class TaskConfigLoader {
	static expandTilde(p: string): string {
		if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) {
			// violations-suppress: shared/no-out-of-repo-path expanding a user-written "~" prefix requires the home directory by definition; this resolves user-level CLI config, not a build artefact path
			return path.join(os.homedir(), p.slice(1));
		}
		return p;
	}

	static resolveGlobalConfigDir(configDirOverride?: string): string {
		// violations-suppress: shared/no-out-of-repo-path the default global config dir is "~/.task" by design (overridable via configDirOverride or the TASK_CONFIG env var); user-level config lives under the home directory, it is not a build artefact path
		const raw = configDirOverride ?? process.env['TASK_CONFIG'] ?? path.join(os.homedir(), '.task');
		return TaskConfigLoader.expandTilde(raw);
	}

	/** Parses one config file (absent or empty: undefined). Invalid YAML or a top level that is not a mapping throws, naming the file. */
	static readConfigFile<T = Record<string, unknown>>(filePath: string): T | undefined {
		return loadYamlFile<T>(filePath);
	}

	/** Parses the TEXT of a config file (read once by the caller); `name` is what errors call it. Same rules as {@link readConfigFile}. */
	/** The YAML text of a config (the values of a file, written back). Comments of the file it replaces are not carried over. */
	static renderConfig(values: Record<string, unknown>): string {
		return yaml.dump(values);
	}

	static parseConfigText<T = Record<string, unknown>>(text: string, name: string): T | undefined {
		return parseYamlText<T>(text, name);
	}

	/** The global config (`config.yml` of the global config dir): defaults; empty when absent. A `hooks` key is refused by task-service (`RemovedConfigKeyError`), which reads this file for every project. */
	static loadGlobal(configDirOverride?: string): TaskGlobalConfig {
		const dir = TaskConfigLoader.resolveGlobalConfigDir(configDirOverride);
		return loadYamlFile<TaskGlobalConfig>(path.join(dir, 'config.yml')) ?? {};
	}

	/**
	 * Builds the resolved config from the global config and the project config, both already read (and, for a project of the
	 * shared registry, already merged along its parent chain by task-service). `source` names the file of the project config
	 * in the status errors.
	 */
	static resolve(input: {
		global: TaskGlobalConfig;
		project: TaskProjectConfig;
		source: string;
	}): TaskResolvedConfig {
		const { global: globalConfig, project: projectConfig } = input;
		const { statuses, defaultStatus, terminalStatuses, negativeStatuses } = resolveStatuses(
			projectConfig.statuses ?? DEFAULT_STATUSES,
			input.source
		);

		const priorities = [...(projectConfig.priorities ?? DEFAULT_PRIORITIES)];
		return {
			statuses,
			defaultStatus,
			terminalStatuses,
			negativeStatuses,
			types: projectConfig.types ?? [],
			priorities,
			...(projectConfig.board === undefined ? {} : { board: projectConfig.board }),
			defaults: {
				priority: resolveDefaultPriority(
					projectConfig.defaults?.priority,
					globalConfig.defaults?.priority,
					priorities
				),
				leaseMinutes:
					projectConfig.defaults?.leaseMinutes ??
					globalConfig.defaults?.leaseMinutes ??
					DEFAULT_LEASE_MINUTES,
			},
		};
	}

	/** The global config alone (the default statuses and the global defaults): the project part comes from {@link TaskConfigLoader.resolve}. */
	static load(options?: { configDir?: string }): TaskResolvedConfig {
		return TaskConfigLoader.resolve({
			global: TaskConfigLoader.loadGlobal(options?.configDir),
			project: {},
			source: 'the default statuses',
		});
	}

	/**
	 * Rewrites the `types` list of one config file (created when missing); the other keys are kept. The directory is created only
	 * with `createDirectory` (a config layer of the shared registry may not exist yet; without it a vanished folder stays an error).
	 * `writeFile` defaults to a plain write; task-service injects an atomic one.
	 */
	static updateTypes(
		configPath: string,
		change: (types: string[]) => string[],
		writeFile: (file: string, content: string) => void = (file, content) => fs.writeFileSync(file, content, 'utf8'),
		options: { createDirectory?: boolean } = {}
	): void {
		const projectConfig = loadYamlFile<TaskProjectConfig>(configPath) ?? {};
		projectConfig.types = change(projectConfig.types ?? []);
		if (options.createDirectory === true) fs.mkdirSync(path.dirname(configPath), { recursive: true });
		writeFile(configPath, yaml.dump(renameLegacyStorageKey(projectConfig)));
	}

	/**
	 * Sets (or, with an undefined `value`, removes) ONE top-level key of a config file; the other keys are kept. Removing a key
	 * that is not there (or from a missing file) writes nothing. The folder is created only with `createDirectory`.
	 */
	static updateSection<K extends keyof TaskProjectConfig>(
		configPath: string,
		key: K,
		value: TaskProjectConfig[K] | undefined,
		writeFile: (file: string, content: string) => void = (file, content) => fs.writeFileSync(file, content, 'utf8'),
		options: { createDirectory?: boolean } = {}
	): void {
		const projectConfig = loadYamlFile<TaskProjectConfig>(configPath) ?? {};
		if (value === undefined) {
			if (projectConfig[key] === undefined) return;
			delete projectConfig[key];
		} else {
			projectConfig[key] = value;
		}
		if (options.createDirectory === true) fs.mkdirSync(path.dirname(configPath), { recursive: true });
		writeFile(configPath, yaml.dump(renameLegacyStorageKey(projectConfig)));
	}
}
