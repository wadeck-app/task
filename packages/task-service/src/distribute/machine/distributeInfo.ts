// What the distribute plugin PRINTS for the admin of a node: the alias text, the allow templates and a local check. Nothing is
// submitted, signed or sent: the admin runs the machine verbs with these texts.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { APPLY_SCHEMA } from '../apply/applyCommand.js';
import { ADAPTER_DIR, ADAPTER_FILE, ADAPTER_SOURCE } from './adapterScript.js';

/** The characters a typed entry accepts in a fixed word (machine's typed grammar: `[A-Za-z0-9._/:@+-]`). */
const FIXED_WORD = /^[A-Za-z0-9._/:@+-]+$/;
/** The longest alias text machine accepts. */
const ALIAS_MAX = 512;

export interface AliasInfo {
	/** The text of the alias `task` for this node: node, the staged adapter, the word `apply`. */
	text: string;
	nodePath: string;
	adapterPath: string;
	/** Why the text cannot be a typed alias, one entry per problem, each with its fix. Empty = usable. */
	problems: string[];
}

function toForward(p: string): string {
	return p.replace(/\\/g, '/');
}

export function describeAlias(input: { configDir: string; nodePath: string }): AliasInfo {
	const nodePath = toForward(input.nodePath);
	const adapterPath = toForward(path.join(input.configDir, ADAPTER_DIR, ADAPTER_FILE));
	const text = `${nodePath} ${adapterPath} apply`;
	const problems: string[] = [];
	for (const [what, value] of [['node', nodePath], ['the staged adapter', adapterPath]] as const) {
		if (!FIXED_WORD.test(value)) {
			problems.push(
				`the path of ${what} (${value}) has a character a typed alias cannot hold (space, ~ or another outside [A-Za-z0-9._/:@+-]). Fix: use ${what === 'node' ? 'a node installed in a path without them' : 'a config directory without them (set the task config dir)'}.`
			);
		}
	}
	if (text.length > ALIAS_MAX) problems.push(`the alias text is ${String(text.length)} characters, over the ${String(ALIAS_MAX)} machine accepts. Fix: use shorter paths.`);
	return { text, nodePath, adapterPath, problems };
}

/** An entry of the batch-allow manifest v1 (machine's own format, validated with `machine batch-allow --check`). */
export interface AllowEntry {
	id: string;
	text: string;
	why: string;
	for: 'permanent';
	stdin?: { format: 'json'; chars: ['utf8-text']; max: '16k' };
}

export interface AllowManifest {
	v: 1;
	name: 'task distribute';
	/** The definition of `<@task>` PROPOSED for the target (the admin reads it in full before signing). */
	aliases: Array<{ name: 'task'; text: string }>;
	entries: AllowEntry[];
}

/**
 * The `batch-allow` manifest v1 of the catalogue: one template per operation, the same for every proposer. The schema is a literal
 * word in each entry (`--schema 1`): a new schema is a new entry, signed on purpose. The alias text is the one of the node it is
 * printed on; another OS or user needs its own text (`machine admin allow-set-all --alias-defs`).
 */
export function describeAllowSet(aliasText: string): AllowManifest {
	const common = `-p <p:name> --schema ${String(APPLY_SCHEMA)}`;
	return {
		v: 1,
		name: 'task distribute',
		aliases: [{ name: 'task', text: aliasText }],
		entries: [
			{
				id: 'task-new',
				text: `<@task> new ${common} --stdin`,
				why: 'create a task on every node (title and description as JSON on stdin)',
				for: 'permanent',
				stdin: { format: 'json', chars: ['utf8-text'], max: '16k' },
			},
			{
				id: 'task-claim',
				text: `<@task> claim ${common} --task <t:name> --claimant <c:name>`,
				why: 'claim a task for the named claimant; the first claim in the log wins (the claimant is carried in the command: the origin is not authenticated, MACH-280)',
				for: 'permanent',
			},
		],
	};
}

export interface DistributeCheck {
	adapter: { path: string; state: 'current' | 'outdated' | 'missing' };
	alias: AliasInfo;
	/** Every problem with its fix; empty = this node is ready to be offered the allow set. */
	problems: string[];
}

export function checkDistribute(input: { configDir: string; nodePath: string }): DistributeCheck {
	const alias = describeAlias(input);
	const file = path.join(input.configDir, ADAPTER_DIR, ADAPTER_FILE);
	const state: DistributeCheck['adapter']['state'] = !fs.existsSync(file)
		? 'missing'
		: fs.readFileSync(file, 'utf8') === ADAPTER_SOURCE
			? 'current'
			: 'outdated';
	const problems = [...alias.problems];
	if (state !== 'current') problems.push(`the staged adapter is ${state} (${file}). Fix: run task cli register.`);
	return { adapter: { path: toForward(file), state }, alias, problems };
}
