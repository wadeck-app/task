// What one source task becomes on the target, and what of it is lost (design 1.8). Pure: reads a record, the two endpoints and the
// options, writes the losses into the ledger, touches no backend. The plan (migratePlan.ts) and the run (migrateRun.ts) use the same
// result, so what the dry run printed is what the run does.
import { formatQualifiedId } from '@wadeck-app/project-sdk';
import { resolveTypeValidationStrategy } from '@wadeck-app/task-core';
import type { LinkType, VersionedRecord } from '@wadeck-app/task-core';

import type { LossLedger } from './lossLedger.js';
import type { MigrationEndpoint, MigrationOptions } from './migrateTypes.js';

/** The metadata key that records where a migrated task came from; its value is the qualified id of the source task. */
export const MIGRATED_FROM_KEY = 'migratedFrom';

/** The key of the note comment (the history of the task) in the markers. */
export const NOTE_KEY = 'history';

/** The text that marks a comment as written by a migration, so that a second run recognises it and does not write it again. */
export function commentMarker(qualifiedId: string, key: string): string {
	return `[migrated from ${qualifiedId}#${key}]`;
}

export interface MappedComment {
	/** The id of the comment in the source, or {@link NOTE_KEY} for the note. */
	key: string;
	/** The text to write, header included. */
	text: string;
	/** Passed as the author when the target stores authors. */
	author?: string;
}

export interface MappedTask {
	sourceId: string;
	/** `<source project id>/<source task id>`: the value of the marker. */
	qualifiedId: string;
	title: string;
	description?: string;
	status: string;
	/** Only when the target keeps the creation instant. */
	createdAt?: string;
	type?: string;
	/** Only when the target carries priorities and lists this one. */
	priority?: string;
	/** Only when the target carries assignees. `claimedAt` and `leaseUntil` are never migrated: a lease belongs to the source system. */
	assignee?: string;
	labels: string[];
	/** The metadata of the task (the marker is not in it). */
	meta: Record<string, string>;
	links: Array<{ type: LinkType; sourceTarget: string }>;
	/** Links to a task outside the selection: not written now, kept in the journal and written when that task is migrated. */
	deferredLinks?: Array<{ type: LinkType; sourceTarget: string }>;
	comments: MappedComment[];
	/** Writes `--comments digest|none` saves against one comment each (0 for `each`). */
	commentsSaved?: number;
}

export interface MapContext {
	source: MigrationEndpoint;
	target: MigrationEndpoint;
	options: MigrationOptions;
	ledger: LossLedger;
	/** Every task id of the source (to tell a link to a missing task). */
	sourceIds: ReadonlySet<string>;
	/** With a selection: the source tasks the target holds or gets in this run; a link to any other source task is `links:excluded`. */
	available?: ReadonlySet<string>;
}

/** Between the blocks of a digest. */
const DIGEST_SEPARATOR = '\n\n---\n\n';

/** The key of part `index` (1-based) of the digest of a task. */
export function digestKey(index: number): string {
	return `digest-${index}`;
}

/**
 * The blocks (one per comment, and the history note) as the comments of ONE digest: packed in order, a new comment only when the next
 * block would pass the target's limit. Each part ends with its own marker, so a part is never written twice. A block longer than the
 * limit alone is cut (a loss of the kind `text-length`, reported by the caller).
 */
export function digestComments(
	qualifiedId: string,
	blocks: readonly string[],
	max: number | undefined
): { comments: MappedComment[]; cut: boolean } {
	const marked = (part: readonly string[], index: number): string =>
		`${part.join(DIGEST_SEPARATOR)}\n\n${commentMarker(qualifiedId, digestKey(index))}`;
	if (max === undefined) return { comments: [{ key: digestKey(1), text: marked(blocks, 1) }], cut: false };
	// The room a part keeps for its marker line (an index of up to four digits).
	const budget = Math.max(1, max - (2 + commentMarker(qualifiedId, digestKey(9999)).length));
	const parts: string[][] = [];
	let cut = false;
	let current: string[] = [];
	let length = 0;
	for (const block of blocks) {
		let text = block;
		if (text.length > budget) {
			text = cutText(text, budget).text;
			cut = true;
		}
		const added = (current.length === 0 ? 0 : DIGEST_SEPARATOR.length) + text.length;
		if (current.length > 0 && length + added > budget) {
			parts.push(current);
			current = [];
			length = 0;
		}
		length += (current.length === 0 ? 0 : DIGEST_SEPARATOR.length) + text.length;
		current.push(text);
	}
	if (current.length > 0) parts.push(current);
	return {
		comments: parts.map((part, index) => ({ key: digestKey(index + 1), text: marked(part, index + 1) })),
		cut,
	};
}

/** The text cut to `max` characters, ending with a note that says so; unchanged when it fits. */
export function cutText(text: string, max: number | undefined): { text: string; cut: boolean } {
	if (max === undefined || text.length <= max) return { text, cut: false };
	const note = `\n[cut by task migrate: the original has ${text.length} characters]`;
	return { text: text.slice(0, Math.max(0, max - note.length)) + note, cut: true };
}

function statusLabel(facts: { terminal: boolean; outcome: 'positive' | 'negative' | undefined } | undefined): string {
	if (facts === undefined) return 'unknown';
	if (!facts.terminal) return 'open';
	return `ends the task (${facts.outcome ?? 'positive'})`;
}

function noteText(record: VersionedRecord, qualifiedId: string, keepsCreatedAt: boolean): string {
	const lines = [`Migrated from ${qualifiedId} by task migrate.`];
	if (!keepsCreatedAt) lines.push(`Created ${record.createdAt}.`);
	if (record.history.length > 1) {
		lines.push(
			`Status history: ${record.history.map(entry => `${entry.status} (${entry.timestamp})`).join(' -> ')}`
		);
	}
	const activity = record.activity ?? [];
	if (activity.length > 0) {
		const kinds = new Map<string, number>();
		for (const entry of activity) kinds.set(entry.kind, (kinds.get(entry.kind) ?? 0) + 1);
		lines.push(
			`Other changes in the source: ${activity.length} (${[...kinds].map(([kind, count]) => `${kind} ${count}`).join(', ')})`
		);
	}
	lines.push(commentMarker(qualifiedId, NOTE_KEY));
	return lines.join('\n');
}

export function mapTask(record: VersionedRecord, ctx: MapContext): MappedTask {
	const { source, target, options, ledger } = ctx;
	const caps = target.backend.capabilities;
	const traits = target.traits;
	const id = record.id;
	const qualifiedId = formatQualifiedId(source.project.id, id);

	// Status: the same name, else the target's default (a loss). An outcome that differs is a loss too, the task still gets that status.
	const targetStatuses = target.facts.statuses;
	const sourceStatus = source.facts.statuses.find(status => status.name === record.status);
	const targetStatus = targetStatuses.find(status => status.name === record.status);
	let status = record.status;
	if (targetStatus === undefined) {
		const fallback = targetStatuses.find(candidate => candidate.default)?.name;
		if (fallback === undefined) {
			throw new Error(`the target project defines no default status, so "${record.status}" cannot be mapped`);
		}
		ledger.add('status', id, record.status);
		status = fallback;
	} else if (
		sourceStatus !== undefined &&
		(sourceStatus.terminal !== targetStatus.terminal ||
			(sourceStatus.terminal && sourceStatus.outcome !== targetStatus.outcome))
	) {
		ledger.add(
			'status-outcome',
			id,
			`${record.status}: ${statusLabel(sourceStatus)} in the source, ${statusLabel(targetStatus)} in the target`
		);
	}

	// Title and description. A description over the target's limit is cut (a loss), the title is the backend's business.
	let description: string | undefined;
	if (record.description !== undefined && record.description !== record.title) {
		const cut = cutText(record.description, traits.descriptionMax);
		if (cut.cut) ledger.add('text-length', id, 'description');
		description = cut.text;
	}

	// Type.
	let type: string | undefined;
	if (record.type !== undefined) {
		if (resolveTypeValidationStrategy(target.facts.types).validate(record.type).valid) type = record.type;
		else ledger.add('type', id, record.type);
	}

	// Priority: kept where the target carries priorities and its project lists this one (the same rule as a type).
	let priority: string | undefined;
	if (record.priority !== undefined) {
		const listed = target.facts.priorities;
		if (caps.priority !== true) ledger.add('priority', id, 'the target does not carry priorities');
		else if (listed !== undefined && !listed.includes(record.priority)) {
			ledger.add(
				'priority',
				id,
				`"${record.priority}" is not one of the target priorities (${listed.join(', ')})`
			);
		} else priority = record.priority;
	}

	// Assignee: the name only. The claim (claimedAt, leaseUntil) is NOT migrated: a lease of the source system means nothing on the
	// target, and a held task without lease can be claimed by anyone.
	let assignee: string | undefined;
	if (record.assignee !== undefined) {
		if (caps.assignee === true) assignee = record.assignee;
		else ledger.add('assignee', id, 'the target does not carry assignees');
	}

	// The lease is never migrated: reported for every task that holds one, whatever the target can store.
	if (record.leaseUntil !== undefined) ledger.add('lease', id, 'a claim lease is never migrated');

	// Labels.
	const labels: string[] = [];
	for (const label of record.labels ?? []) {
		const problem = caps.labels ? traits.labelProblem?.(label) : 'the target has no labels';
		if (problem === undefined) labels.push(label);
		else ledger.add('labels', id, problem);
	}

	// Metadata, and the marker that makes a second run recognise the task.
	const meta: Record<string, string> = {};
	const entries = Object.entries(record.meta ?? {}).filter(([key]) => key !== MIGRATED_FROM_KEY);
	for (const [key, value] of entries) {
		if (caps.meta) meta[key] = value;
		else ledger.add('meta', id, undefined);
	}
	if (!caps.meta) ledger.add('marker', id);

	// Links.
	const links: MappedTask['links'] = [];
	const deferredLinks: NonNullable<MappedTask['deferredLinks']> = [];
	for (const link of record.links ?? []) {
		const kind = `links:${link.type}` as const;
		if (!caps.linkTypes.includes(link.type)) ledger.add(kind, id, `${id} ${link.type} ${link.target}`);
		else if (!ctx.sourceIds.has(link.target)) ledger.add('links:dangling', id, `${id} ${link.type} ${link.target}`);
		else if (ctx.available !== undefined && !ctx.available.has(link.target)) {
			ledger.add('links:excluded', id, `${id} ${link.type} ${link.target}`);
			deferredLinks.push({ type: link.type, sourceTarget: link.target });
		} else links.push({ type: link.type, sourceTarget: link.target });
	}

	// Comments: written by the migrating user; the time (and the author, when the target cannot store it) go in a first line.
	// `digest` puts every comment of the task in ONE comment (the author is then always in the text); `none` writes none (a loss).
	const mode = options.comments ?? 'each';
	const comments: MappedComment[] = [];
	const blocks: string[] = [];
	const sourceComments = record.comments ?? [];
	let commentsSaved = 0;
	if (sourceComments.length > 0 && !caps.comments) {
		ledger.add('comments', id, undefined, sourceComments.length);
	} else if (mode === 'none') {
		if (sourceComments.length > 0) ledger.add('comments', id, '--comments none', sourceComments.length);
		commentsSaved = sourceComments.length;
	} else {
		for (const comment of sourceComments) {
			const stored = mode === 'each' && traits.authoredComments && comment.author !== undefined;
			const header =
				`Originally posted ${comment.at}` +
				(comment.author !== undefined && !stored ? ` by ${comment.author}` : '') +
				(comment.editedAt === undefined ? '' : ` (edited ${comment.editedAt})`) +
				` ${commentMarker(qualifiedId, comment.id)}`;
			if (mode === 'digest') {
				blocks.push(`${header}\n\n${comment.text}`);
				continue;
			}
			const cut = cutText(`${header}\n\n${comment.text}`, traits.commentTextMax);
			if (cut.cut) ledger.add('text-length', id, 'comment');
			const author =
				stored && comment.author !== undefined
					? comment.author.slice(0, traits.commentAuthorMax ?? comment.author.length)
					: undefined;
			comments.push({ key: comment.id, text: cut.text, ...(author === undefined ? {} : { author }) });
		}
	}

	// Migration copies no file: those kept with the task, and those a remote source says it holds.
	const files = (record.attachments?.length ?? 0) + (record.withheldFiles ?? 0);
	if (files > 0) ledger.add('attachments', id, undefined, files);

	// History: the creation instant and the status history go in a note when asked (and when the target can hold comments).
	const hasHistory = record.history.length > 1 || (record.activity ?? []).length > 0;
	const noted = options.historyComment && caps.comments;
	if (noted) {
		const note = noteText(record, qualifiedId, traits.keepsCreatedAt);
		// With a digest the note joins it; a task with no comment keeps its note as a comment of its own.
		if (mode === 'digest' && blocks.length > 0) blocks.push(note);
		else comments.push({ key: NOTE_KEY, text: note });
	} else {
		if (hasHistory) ledger.add('history', id);
		if (!traits.keepsCreatedAt) ledger.add('created-at', id);
	}
	if (blocks.length > 0) {
		const digest = digestComments(qualifiedId, blocks, traits.commentTextMax);
		if (digest.cut) ledger.add('text-length', id, 'comment');
		comments.push(...digest.comments);
		commentsSaved = blocks.length - digest.comments.length;
	}

	return {
		sourceId: id,
		qualifiedId,
		title: record.title,
		...(description === undefined ? {} : { description }),
		status,
		...(traits.keepsCreatedAt ? { createdAt: record.createdAt } : {}),
		...(type === undefined ? {} : { type }),
		...(priority === undefined ? {} : { priority }),
		...(assignee === undefined ? {} : { assignee }),
		labels,
		meta,
		links,
		...(deferredLinks.length === 0 ? {} : { deferredLinks }),
		comments,
		...(commentsSaved === 0 ? {} : { commentsSaved }),
	};
}
