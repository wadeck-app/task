// What the distribute plugin PRINTS for the admin of a node: the alias text, the allow templates and a local check. Nothing is
// submitted, signed or sent: the admin runs the machine verbs with these texts.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { APPLY_SCHEMA } from '../apply/applyCommand.js';

/** The characters a typed entry accepts in a fixed word (machine's typed grammar: `[A-Za-z0-9._/:@+-]`). */
const FIXED_WORD = /^[A-Za-z0-9._/:@+-]+$/;
/** The longest alias text machine accepts. */
const ALIAS_MAX = 512;

export interface AliasInfo {
	/** The text of the alias `task` for this node: node, the bin of the global task install, `distribute apply`. */
	text: string;
	nodePath: string;
	binPath: string;
	/** Why the text cannot be a typed alias, one entry per problem, each with its fix. Empty = usable. */
	problems: string[];
}

function toForward(p: string): string {
	return p.replace(/\\/g, '/');
}

/** The bin of the global install that runs this bundle: `<package>/bin/task.js`, beside the bundle `<package>/task.cjs`. */
export function globalBinOf(bundlePath: string): string {
	return path.join(path.dirname(bundlePath), 'bin', 'task.js');
}

export function describeAlias(input: { nodePath: string; binPath: string }): AliasInfo {
	const nodePath = toForward(input.nodePath);
	const binPath = toForward(input.binPath);
	const text = `${nodePath} ${binPath} distribute apply`;
	const problems: string[] = [];
	for (const [what, value] of [['node', nodePath], ['the global task install', binPath]] as const) {
		if (!FIXED_WORD.test(value)) {
			problems.push(
				`the path of ${what} (${value}) has a character a typed alias cannot hold (space, ~ or another outside [A-Za-z0-9._/:@+-]). Fix: use ${what === 'node' ? 'a node installed in a path without them' : 'a global npm prefix without them (npm config set prefix)'}.`
			);
		}
	}
	if (!fs.existsSync(input.binPath)) {
		problems.push(
			`${binPath} does not exist: this task is not the global install (a source checkout or a moved install). Fix: run the globally installed task (npm install -g @wadeck-app/task-cli).`
		);
	}
	if (text.length > ALIAS_MAX) problems.push(`the alias text is ${String(text.length)} characters, over the ${String(ALIAS_MAX)} machine accepts. Fix: use shorter paths.`);
	return { text, nodePath, binPath, problems };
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
			{
				id: 'task-result',
				text: `<@task> result ${common} --task <t:name> --outcome <o:name> --worker <w:name> --stdin`,
				why: 'write a flow result (completed, failed, cancelled, refused) as a comment on the task on every node (comment and run id as JSON on stdin)',
				for: 'permanent',
				stdin: { format: 'json', chars: ['utf8-text'], max: '16k' },
			},
		],
	};
}

export interface DistributeCheck {
	alias: AliasInfo;
	/** Set when the signed alias text was given: whether it equals the text of the current install. */
	signedMatches?: boolean;
	/** Every problem with its fix; empty = this node is ready to be offered the allow set. */
	problems: string[];
}

/** `signed` = the alias text signed on this node: a difference means the install moved and the alias must be signed again (nothing rewrites it). */
export function checkDistribute(input: { nodePath: string; binPath: string; signed?: string }): DistributeCheck {
	const alias = describeAlias(input);
	const problems = [...alias.problems];
	let signedMatches: boolean | undefined;
	if (input.signed !== undefined) {
		signedMatches = input.signed.trim() === alias.text;
		if (!signedMatches) {
			problems.push(
				`the signed alias (${input.signed.trim()}) is not the text of this install (${alias.text}). Fix: sign the new text (task distribute allow-set, then machine batch-allow); nothing rewrites it for you.`
			);
		}
	}
	return { alias, ...(signedMatches === undefined ? {} : { signedMatches }), problems };
}
