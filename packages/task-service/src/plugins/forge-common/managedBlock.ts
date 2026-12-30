// The managed block both forge storages keep in the text of an issue: an HTML comment holding JSON, written by task
// (`<!-- task:begin v1 -->{json}<!-- task:end -->`, last in the text). What it holds is what the forge cannot return itself
// (meta, links). Reading it is the same on every forge; only the names in the messages and the link types read differ, so they
// are parameters.
import { BackendDataError, InvalidTaskFieldError, normalizeHolder } from '@wadeck-app/task-core';
import type { BackendKind, ClaimHolder } from '@wadeck-app/task-core';

const BLOCK = /<!--\s*task:begin\s+v(\d+)\s*-->([\s\S]*?)<!--\s*task:end\s*-->/;
const BLOCK_BEGIN = /<!--\s*task:begin\b/;

export interface BlockLink {
	type: string;
	target: string;
}

export interface BlockReadInput {
	/** The text of the issue, CRLF already read as LF. */
	raw: string;
	backendKind: BackendKind;
	/** The forge as a person writes it in a message (`GitHub`). */
	forgeName: string;
	/** What the messages call the issue (`issue #12`). */
	subject: string;
	/** Where the issue is, for the fix. */
	issueUrl: string;
	/** The link types of the block that are read; the others are ignored. */
	linkTypes: readonly string[];
}

/**
 * The claim of the issue, as the block keeps it (`claim` key): the worker and the instants of its lease. The person responsible is the
 * `assignee` key, apart. Neither forge has a field for them that is not a forge user, so they travel in the block.
 */
export interface BlockClaim {
	claimedBy: string;
	/** ISO instant of the claim. */
	claimedAt?: string;
	/** ISO instant the lease ends. */
	leaseUntil?: string;
	/** Who is behind the claim (host, process...), when the claimer said. The block is public on a public repository: no secret goes here. */
	holder?: ClaimHolder;
}

/** Who is responsible for the issue and who has claimed it. */
export interface BlockHolding {
	/** The person responsible; absent without one. */
	assignee: string | undefined;
	/** The claim; absent when nobody holds it. */
	claim: BlockClaim | undefined;
}

export interface BlockRead extends BlockHolding {
	/** The meta the block holds; absent without a `meta` key. */
	blockMeta: Record<string, string> | undefined;
	/** The whole content of the block; absent when the text has no block. */
	blockData: Record<string, unknown> | undefined;
	/** The links of the block of a wanted type, in the order written. */
	links: BlockLink[];
	/** The text without the block, not trimmed. */
	text: string;
}

/** Reads the block out of `raw`. A block that cannot be read is an error naming the issue, never a guess. */
export function readManagedBlock(input: BlockReadInput): BlockRead {
	const { raw, backendKind, forgeName, subject, issueUrl } = input;
	const fix = `Repair or remove the block between <!-- task:begin v1 --> and <!-- task:end --> on ${issueUrl}`;
	const bad = (message: string, hint: string = fix): BackendDataError =>
		new BackendDataError(backendKind, subject, `the task block of ${subject} ${message}`, hint);
	const match = BLOCK.exec(raw);
	if (match === null) {
		if (BLOCK_BEGIN.test(raw)) throw bad('has no end marker');
		return { assignee: undefined, claim: undefined, blockMeta: undefined, blockData: undefined, links: [], text: raw };
	}
	if (match[1] !== '1') {
		throw bad(
			`has format v${match[1]}, which this version of task does not read`,
			`Update task (task cli update), or remove the block on ${forgeName}`
		);
	}
	let data: unknown;
	try {
		data = JSON.parse(match[2]!);
	} catch (error) {
		throw bad(`is not valid JSON (${error instanceof Error ? error.message : String(error)})`);
	}
	if (typeof data !== 'object' || data === null || Array.isArray(data)) throw bad('is not a JSON object');
	let blockMeta: Record<string, string> | undefined;
	const meta = (data as { meta?: unknown }).meta;
	if (meta !== undefined) {
		if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) {
			throw bad('has a "meta" that is not an object');
		}
		blockMeta = {};
		for (const [key, value] of Object.entries(meta)) {
			if (typeof value !== 'string') throw bad(`has a meta value that is not a text (${key})`);
			blockMeta[key] = value;
		}
	}
	const links: BlockLink[] = [];
	const listed = (data as { links?: unknown }).links;
	if (listed !== undefined) {
		if (!Array.isArray(listed)) throw bad('has a "links" that is not a list');
		for (const link of listed as Array<{ type?: unknown; target?: unknown }>) {
			if (
				typeof link?.type === 'string' &&
				input.linkTypes.includes(link.type) &&
				(typeof link.target === 'string' || typeof link.target === 'number')
			) {
				links.push({ type: link.type, target: String(link.target) });
			}
		}
	}
	let claim: BlockClaim | undefined;
	let assignee: string | undefined;
	const responsible = (data as { assignee?: unknown }).assignee;
	if (responsible !== undefined) {
		if (typeof responsible !== 'string' || responsible.trim() === '') throw bad('has an "assignee" that is not a name');
		assignee = responsible;
	}
	const held = (data as { claim?: unknown }).claim;
	if (held !== undefined) {
		if (typeof held !== 'object' || held === null || Array.isArray(held))
			throw bad('has a "claim" that is not an object');
		const { claimedBy, assignee: legacyName, claimedAt, leaseUntil, holder } = held as Record<string, unknown>;
		// A block written before `claimedBy` existed: the name is in `claim.assignee`. With the instants of a claim it is the holder;
		// without them it is a hand-made assignee, the person responsible.
		const name = claimedBy ?? legacyName;
		if (typeof name !== 'string' || name.trim() === '') throw bad('has a claim without a claimedBy');
		for (const [key, value] of [
			['claimedAt', claimedAt],
			['leaseUntil', leaseUntil],
		] as const) {
			if (value !== undefined && (typeof value !== 'string' || Number.isNaN(Date.parse(value)))) {
				throw bad(`has a claim whose ${key} is not an ISO instant`);
			}
		}
		let readHolder: ClaimHolder | undefined;
		if (holder !== undefined) {
			if (typeof holder !== 'object' || holder === null || Array.isArray(holder)) {
				throw bad('has a claim whose holder is not an object');
			}
			try {
				readHolder = normalizeHolder(holder as ClaimHolder);
			} catch (error) {
				if (error instanceof InvalidTaskFieldError)
					throw bad(`has a claim whose holder is not valid (${error.message})`);
				throw error;
			}
		}
		if (claimedBy === undefined && claimedAt === undefined && leaseUntil === undefined) {
			assignee ??= name;
		} else {
			claim = {
				claimedBy: name,
				...(claimedAt === undefined ? {} : { claimedAt: claimedAt as string }),
				...(leaseUntil === undefined ? {} : { leaseUntil: leaseUntil as string }),
				...(readHolder === undefined ? {} : { holder: readHolder }),
			};
		}
	}
	return { assignee, claim, blockMeta, blockData: data as Record<string, unknown>, links, text: raw.replace(BLOCK, '') };
}

const blockOf = (data: Record<string, unknown>): string =>
	`<!-- task:begin v1 -->${JSON.stringify(data)}<!-- task:end -->`;

/** The text to write: the visible text, then the managed block when it holds anything (the block is last, an empty one is dropped). */
export function composeBody(visibleText: string, data: Record<string, unknown> | undefined): string {
	if (data === undefined || Object.keys(data).length === 0) return visibleText;
	return visibleText === ''
		? blockOf(data)
		: `${visibleText}

${blockOf(data)}`;
}

/** The text task puts between the visible text and a block it appends. */
const BLOCK_SEPARATOR = '\n\n';

/**
 * The raw text with its managed block replaced by one holding `data`, every other byte kept (no trim, no line-ending change). A text
 * without a block gets the block appended after `\n\n` (or alone when the text is empty). An empty `data` removes the block, and the
 * `\n\n` task put before it when it is still there, so a claim followed by a release gives the text back as it was. A block that
 * cannot be read is not this function's business: callers read it first.
 */
export function replaceManagedBlock(raw: string, data: Record<string, unknown> | undefined): string {
	const empty = data === undefined || Object.keys(data).length === 0;
	const match = BLOCK.exec(raw);
	if (match === null) return empty ? raw : raw === '' ? blockOf(data) : `${raw}${BLOCK_SEPARATOR}${blockOf(data)}`;
	const start = match.index;
	const end = start + match[0].length;
	if (!empty) return `${raw.slice(0, start)}${blockOf(data)}${raw.slice(end)}`;
	const before = raw.slice(0, start);
	const kept = before.endsWith(BLOCK_SEPARATOR) ? before.slice(0, -BLOCK_SEPARATOR.length) : before;
	return `${kept}${raw.slice(end)}`;
}

/**
 * Runs a read of the managed block and returns its result, or the typed data error when the block cannot be read. Anything else
 * (a bug, an out-of-memory) is thrown: only a problem of the block's content is a value.
 */
export function tryReadBlock<T>(read: () => T): T | BackendDataError {
	try {
		return read();
	} catch (error) {
		if (error instanceof BackendDataError) return error;
		throw error;
	}
}
