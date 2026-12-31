// Textual edit of the top-level sections of a config.yml: the listed sections are rewritten, every other byte is kept.
import * as yaml from 'js-yaml';

import type { TaskProjectConfig } from './TaskConfigLoader.js';

/** What `task config sync` shares, by explicit list. Never the `storage` section, a path, a token or anything node-specific. */
export const SHAREABLE_CONFIG_KEYS = ['statuses', 'types', 'priorities', 'fields', 'defaults', 'board'] as const;
export type ShareableConfig = Partial<Pick<TaskProjectConfig, (typeof SHAREABLE_CONFIG_KEYS)[number]>>;

/** The file is written in a way the sections cannot be replaced in without touching the rest. Nothing was written. */
export class ConfigEditError extends Error {
	constructor(reason: string) {
		super(
			`this config.yml cannot be edited section by section (${reason}). Write it in block style, one top-level key per line, then retry. Nothing was written.`
		);
		this.name = 'ConfigEditError';
	}
}

interface Block {
	key: string;
	start: number;
	end: number;
}

const KEY_LINE = /^["']?([A-Za-z_][A-Za-z0-9_-]*)["']?[ \t]*:(?:\s|$)/;
/** A line that continues the block above it. */
const CONTINUES = /^(?:[ \t]+\S|-(?:\s|$))/;
const IGNORABLE = /^[ \t]*(?:#.*)?\r?\n?$/;

function blocksOf(lines: readonly string[]): Block[] {
	const blocks: Block[] = [];
	for (let i = 0; i < lines.length; i++) {
		const key = KEY_LINE.exec(lines[i]!)?.[1];
		if (key === undefined) continue;
		let end = i + 1;
		// Comments and blank lines belong to the block only when more of it follows.
		for (let j = i + 1; j < lines.length; j++) {
			if (CONTINUES.test(lines[j]!)) end = j + 1;
			else if (!IGNORABLE.test(lines[j]!)) break;
		}
		blocks.push({ key, start: i, end });
		i = end - 1;
	}
	return blocks;
}

const canonical = (value: unknown): string =>
	JSON.stringify(value, (_key, item: unknown) =>
		typeof item === 'object' && item !== null && !Array.isArray(item)
			? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
			: item
	) ?? 'undefined';

function parse(text: string): Record<string, unknown> {
	let value: unknown;
	try {
		value = yaml.load(text);
	} catch (error) {
		throw new ConfigEditError(
			`not YAML after the edit: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`
		);
	}
	return (value ?? {}) as Record<string, unknown>;
}

/**
 * The text with the sections of `changes` replaced (`undefined`: removed), new ones appended. The result is parsed back and
 * compared with what was asked: any other difference is a {@link ConfigEditError}.
 */
export function replaceConfigSections(text: string, changes: Record<string, unknown>): string {
	const lines = text === '' ? [] : text.split(/(?<=\n)/);
	const blocks = blocksOf(lines);
	const expected = parse(text);
	const render = (key: string, value: unknown): string =>
		yaml.dump({ [key]: value }, { lineWidth: -1, noRefs: true });
	const pieces = [...lines];
	const appended: string[] = [];
	for (const [key, value] of Object.entries(changes)) {
		const block = blocks.find(candidate => candidate.key === key);
		if (value === undefined) delete expected[key];
		else expected[key] = value;
		if (block === undefined) {
			if (value !== undefined) appended.push(render(key, value));
			continue;
		}
		pieces.fill('', block.start, block.end);
		if (value !== undefined) pieces[block.start] = render(key, value);
	}
	let out = pieces.join('');
	if (appended.length > 0) out += `${out === '' || out.endsWith('\n') ? '' : '\n'}${appended.join('')}`;
	if (canonical(parse(out)) !== canonical(expected))
		throw new ConfigEditError('the edit would change something else');
	return out;
}
