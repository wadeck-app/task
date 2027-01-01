// GitLab issue JSON -> task shapes, pure: summaries for lists, the record for a read, the status history replayed from the label and
// state events, the activity rows, the comments. Nothing here talks to the network; the backend feeds it what it fetched.
//
// Verified against gitlab.com Free on 2026-11-09 (fixtures/live-conformance.json). Label names are compared EXACTLY (GitLab labels are
// case sensitive: `bug` and `Bug` are two labels). Mapping (design 2.1; each row is documented in CLAUDE.md "Storage: gitlab"):
//   id            the issue iid as a string (`ids: assigned`)
//   title         the issue title
//   description   the description without the managed task block; absent when empty or equal to the title (CRLF read as LF)
//   status        state (opened/closed) + the status labels, through the statusMap (gitlabStatusMapping.ts)
//   labels        the issue labels without the status labels, the type labels, the priority labels and (with fills.meta: labels) the meta labels
//   priority      a priority label (priorityPrefix + name, or a name of priorityMap): GitLab Free has no native priority field
//   assignee      the managed block of the description (`assignee`; `claim`: leaseUntil, holder): never a GitLab user
//   type          a type label (typePrefix / typeMap.label), else a native issue_type that typeMap names (incident, task)
//   meta          only with fills.meta: labels (`meta:key=value`) or body-block
//   parentId      the parent of a native Task (GraphQL hierarchy widget, read by the backend; capability hierarchy: limited)
//   links         duplicateOf / causedBy from the managed block when declared
//   history       replayed from resource_label_events + resource_state_events through the same status mapping
//   activity      the label events that are not status labels (type, meta, labels) and the system notes of title, description, type
//                 and hierarchy (activityOf); a system note nobody documented is kept as an 'other' entry with its text
import { BackendDataError, activityPreview } from '@wadeck-app/task-core';
import type { ActivityEntry, TaskComment, TaskLink, TaskRecord, TaskSummary } from '@wadeck-app/task-core';

import { readManagedBlock, tryReadBlock } from '../../forge-common/managedBlock.js';
import type { BlockClaim, BlockHolding } from '../../forge-common/managedBlock.js';
import type { ReadNotice } from '../../kinds.js';
import { isPriorityLabel, priorityOfLabel, readPriority } from './gitlabPriority.js';
import type { PriorityContext } from './gitlabPriority.js';
import type { GitLabSettings } from '../gitlabOptions.js';
import type { StatusMapper } from './gitlabStatusMapping.js';
import type { ApiIssue, ApiLabelEvent, ApiNote, ApiStateEvent } from '../api/gitlabTypes.js';

export interface MapContext {
	settings: GitLabSettings;
	mapper: StatusMapper;
	/** `fills.meta: labels` is declared: meta labels are meta, not labels. */
	metaFromLabels: boolean;
	/** `fills.meta: body-block` is declared: the meta is read from the managed block of the description. */
	metaFromBlock: boolean;
	/** The valid task types of the project (empty = any). */
	projectTypes: readonly string[];
	/** How a priority is read from an issue (its priority label) and written. */
	priority: PriorityContext;
	/** Called for something left out of a read that the user should know. */
	notice: (notice: ReadNotice) => void;
	/** The page of an issue on GitLab, for the fix a message gives. */
	issueUrl: (iid: number) => string;
}

export const iso = (instant: string): string => new Date(instant).toISOString();

export function labelNames(issue: ApiIssue): string[] {
	return issue.labels.map(label => (typeof label === 'string' ? label : label.name));
}

/** The label of a deleted task when `fills.delete: tombstone` is declared: such an issue is hidden from every read. Reserved. */
export const TOMBSTONE_LABEL = 'task:deleted';

export function isTombstone(issue: ApiIssue): boolean {
	return labelNames(issue).some(name => name === TOMBSTONE_LABEL);
}

export function statusOfIssue(issue: ApiIssue, ctx: MapContext): string {
	return ctx.mapper.statusOf({ iid: issue.iid, state: issue.state, labels: labelNames(issue) });
}

/** The task priority an issue has (its priority label); undefined without one. */
export function priorityOf(issue: ApiIssue, ctx: MapContext): string | undefined {
	return readPriority(issue, labelNames(issue), ctx.priority, ctx.issueUrl, text => {
		if (ctx.priority.reported.has(text)) return;
		ctx.priority.reported.add(text);
		ctx.notice({ kind: 'ignored', text });
	});
}

/**
 * Who holds the issue (the claim of its managed block), for a LIST: a block that cannot be read must not fail the whole list, so
 * the issue reads as held by nobody and the read says so (the write that touches the issue reports the block as an error).
 */
function holdingForSummary(issue: ApiIssue, ctx: MapContext): BlockHolding | undefined {
	if (!(issue.description ?? '').includes('task:begin')) return undefined;
	const read = readBody(issue, ctx);
	if (!(read instanceof BackendDataError)) return read;
	// One notice per issue and context, however many times the issue is summarised (list, forest, children...).
	let told = unreadableBlocksTold.get(ctx);
	if (told === undefined) {
		told = new Set<number>();
		unreadableBlocksTold.set(ctx, told);
	}
	if (!told.has(issue.iid)) {
		told.add(issue.iid);
		ctx.notice({
			kind: 'ignored',
			text: `${read.message}; its assignee and lease read as none until it is repaired (${read.hint})`,
		});
	}
	return undefined;
}

// The issues whose unreadable block a context already reported (a WeakMap: the set lives and dies with the context).
const unreadableBlocksTold = new WeakMap<MapContext, Set<number>>();

/** `parentIid`: the parent of the issue when the caller knows it (the REST issue does not carry it). */
export function toSummary(issue: ApiIssue, ctx: MapContext, parentIid?: number): TaskSummary {
	const priority = priorityOf(issue, ctx);
	const holding = holdingForSummary(issue, ctx);
	const claim = holding?.claim;
	const type = typeForSummary(issue, ctx);
	const labels = userLabels(issue, ctx);
	return {
		id: String(issue.iid),
		title: issue.title,
		status: statusOfIssue(issue, ctx),
		createdAt: iso(issue.created_at),
		// The forge moves updated_at with any change of the issue (edit, label, state, comment).
		updatedAt: iso(issue.updated_at),
		// Only the closing instant: GitLab does not tell when a label status was set.
		...(issue.state === 'closed' && typeof issue.closed_at === 'string'
			? { statusSince: iso(issue.closed_at) }
			: {}),
		...(parentIid === undefined ? {} : { parentId: String(parentIid) }),
		...(priority === undefined ? {} : { priority }),
		...(type === undefined ? {} : { type }),
		...(holding?.assignee === undefined ? {} : { assignee: holding.assignee }),
		...(claim === undefined ? {} : { claimUntil: claim.leaseUntil }),
		// The same payload: no extra request.
		...(labels.length === 0 ? {} : { labels }),
	};
}

/**
 * The type of an issue for a LIST row (the board's `type` sort): the same rule as `typeOf`, which comes from the labels and the native type of
 * the SAME payload (no extra request). An issue that carries two type labels is a data error `typeOf` reports when that task is read; a list
 * must not fail on it, so the row has no type (it sorts last).
 */
function typeForSummary(issue: ApiIssue, ctx: MapContext): string | undefined {
	try {
		return typeOf(issue, ctx);
	} catch (error) {
		if (error instanceof BackendDataError) return undefined;
		throw error;
	}
}

/// ---- description: the visible text and the managed block ----

export interface BodyParts {
	description: string | undefined;
	/** The links the managed block holds (`duplicateOf`, `causedBy`): what GitLab cannot return. */
	blockLinks: TaskLink[];
	/** The meta the managed block holds (always read; only used with `fills.meta: body-block`). */
	blockMeta: Record<string, string> | undefined;
	/** The person responsible (block key `assignee`); absent without one. */
	assignee: string | undefined;
	/** Who holds the issue (the `claim` of the block); absent without one. */
	claim: BlockClaim | undefined;
	/** The whole content of the managed block, to be written back with a change; absent when the description has no block. */
	blockData: Record<string, unknown> | undefined;
	/** The description without the block, trimmed (CRLF as LF): what a write puts back in front of the block. */
	visibleText: string;
}

/**
 * Splits the description of an issue: the managed block (HTML comment holding JSON, written by task) is removed from the description
 * and read for the links GitLab cannot return. A block that cannot be read is an error naming the issue, never a guess.
 */
export function splitBody(issue: ApiIssue, ctx: MapContext): BodyParts {
	const raw = (issue.description ?? '').replace(/\r\n/g, '\n');
	const block = readManagedBlock({
		raw,
		backendKind: 'gitlab',
		forgeName: 'GitLab',
		subject: `issue #${issue.iid}`,
		issueUrl: ctx.issueUrl(issue.iid),
		linkTypes: ['duplicateOf', 'causedBy'],
	});
	const trimmed = block.text.trim();
	return {
		description: trimmed === '' || trimmed === issue.title ? undefined : trimmed,
		blockLinks: block.links.map((link): TaskLink => ({ type: link.type as TaskLink['type'], target: link.target })),
		blockMeta: block.blockMeta,
		assignee: block.assignee,
		claim: block.claim,
		blockData: block.blockData,
		visibleText: trimmed,
	};
}

/** The description of the issue split, or the data error of its block: for the callers that need the answer more than once. */
export function readBody(issue: ApiIssue, ctx: MapContext): BodyParts | BackendDataError {
	return tryReadBlock(() => splitBody(issue, ctx));
}

export { composeBody } from '../../forge-common/managedBlock.js';

// ---- labels, type, meta ----

export function isTypeLabel(name: string, ctx: MapContext): boolean {
	const { typePrefix, typeMap } = ctx.settings;
	return (
		name.startsWith(typePrefix) ||
		Object.values(typeMap).some(rule => rule.label !== undefined && rule.label === name)
	);
}

export function isMetaLabel(name: string, ctx: MapContext): boolean {
	return ctx.metaFromLabels && name.startsWith(ctx.settings.metaPrefix);
}

/** Labels that are neither a status, a type, a priority nor (with the fill) a meta entry. */
export function userLabels(issue: ApiIssue, ctx: MapContext): string[] {
	return labelNames(issue).filter(
		name =>
			!ctx.mapper.isStatusLabel(name) &&
			!isTypeLabel(name, ctx) &&
			!isPriorityLabel(name, ctx.priority) &&
			!isMetaLabel(name, ctx)
	);
}

/** The task type name of a type label, or undefined when the label is not one. */
export function typeOfLabel(name: string, ctx: MapContext): string | undefined {
	const { typePrefix, typeMap } = ctx.settings;
	for (const [type, rule] of Object.entries(typeMap)) {
		if (rule.label !== undefined && rule.label === name) return type;
	}
	return name.startsWith(typePrefix) ? name.slice(typePrefix.length) : undefined;
}

export function typeOf(issue: ApiIssue, ctx: MapContext): string | undefined {
	const fromLabels = labelNames(issue)
		.map(name => ({ name, type: typeOfLabel(name, ctx) }))
		.filter((entry): entry is { name: string; type: string } => entry.type !== undefined && entry.type !== '');
	if (fromLabels.length > 1) {
		throw new BackendDataError(
			'gitlab',
			`issue #${issue.iid}`,
			`issue #${issue.iid} carries two type labels (${fromLabels.map(entry => entry.name).join(', ')})`,
			`Remove one of them on ${ctx.issueUrl(issue.iid)}`
		);
	}
	if (fromLabels.length === 1) return fromLabels[0]!.type;
	const native = issue.issue_type;
	// An Issue is the default; a native Task is the type of a hierarchy child, never a task type (it has none unless a type label says so).
	if (native === undefined || native === 'issue' || native === 'task') return undefined;
	const mapped = Object.entries(ctx.settings.typeMap).find(([, rule]) => rule.issueType === native);
	return mapped?.[0];
}

/** The label that holds one meta entry: `meta:key=value`. */
export function metaLabelName(key: string, value: string, ctx: MapContext): string {
	return `${ctx.settings.metaPrefix}${key}=${value}`;
}

/** Why this meta key or value cannot be a label, as a sentence; undefined when it can. */
export function metaLabelProblem(key: string, value: string): string | undefined {
	if (key === '') return 'a metadata key cannot be empty';
	if (key.includes(',') || value.includes(',')) {
		return `the metadata "${key}" holds a comma, which cannot be part of a GitLab label name`;
	}
	if (key !== key.trim() || value !== value.trim()) {
		return `the metadata "${key}" starts or ends with a space, which GitLab trims from a label name`;
	}
	if (key.includes('=')) return `the metadata key "${key}" contains "=", which separates key and value in the label`;
	return undefined;
}

/** key and value of a meta label name; undefined when the name is not a meta label. Throws BackendDataError for a malformed one. */
export function parseMetaLabel(name: string, ctx: MapContext, iid: number): { key: string; value: string } | undefined {
	if (!isMetaLabel(name, ctx)) return undefined;
	const rest = name.slice(ctx.settings.metaPrefix.length);
	const at = rest.indexOf('=');
	const key = at < 0 ? rest : rest.slice(0, at);
	if (key === '') {
		throw new BackendDataError(
			'gitlab',
			`issue #${iid}`,
			`issue #${iid} has the meta label "${name}" without a key`,
			`Rename it ${ctx.settings.metaPrefix}<key>=<value> or remove it on ${ctx.issueUrl(iid)}`
		);
	}
	return { key, value: at < 0 ? '' : rest.slice(at + 1) };
}

export function metaOf(issue: ApiIssue, ctx: MapContext): Record<string, string> | undefined {
	if (ctx.metaFromBlock) {
		const meta = splitBody(issue, ctx).blockMeta;
		return meta === undefined || Object.keys(meta).length === 0 ? undefined : meta;
	}
	if (!ctx.metaFromLabels) return undefined;
	const meta: Record<string, string> = {};
	for (const name of labelNames(issue)) {
		const entry = parseMetaLabel(name, ctx, issue.iid);
		if (entry === undefined) continue;
		if (Object.hasOwn(meta, entry.key)) {
			throw new BackendDataError(
				'gitlab',
				`issue #${issue.iid}`,
				`issue #${issue.iid} has two meta labels for the key "${entry.key}"`,
				`Remove one of them on ${ctx.issueUrl(issue.iid)}`
			);
		}
		meta[entry.key] = entry.value;
	}
	return Object.keys(meta).length === 0 ? undefined : meta;
}

// ---- comments ----

/** The user notes of an issue as task comments; system notes (GitLab's own bookkeeping) are not comments. */
export function commentsOf(notes: readonly ApiNote[]): TaskComment[] {
	return notes
		.filter(note => !note.system)
		.map(note => ({
			id: String(note.id),
			at: iso(note.created_at),
			text: note.body,
			...(note.updated_at !== note.created_at ? { editedAt: iso(note.updated_at) } : {}),
			...(note.author === null ? {} : { author: note.author.username }),
		}));
}

// ---- label and state events: history and activity ----

interface Replay {
	state: 'opened' | 'closed';
	labels: string[];
}

/** Label events of an issue created with labels may come a moment after its creation (measured on GitHub; UNVERIFIED on GitLab). */
const CREATION_WINDOW_MS = 2000;
/**
 * VERIFIED-LIVE (gitlab.com, 2026-11-09): for one PUT that swaps labels and closes, the state event is about 0.5 s EARLIER than the
 * label events, and all the label events of that PUT carry the SAME `created_at` (`add` before `remove`); the events of two PUTs 0.8 s
 * apart are distinct. So the state event of a change is looked for within a second of the label events, preferring the label events
 * that come AFTER it.
 */
const GROUP_WINDOW_MS = 1000;
/** Label events closer than this are the events of one PUT. */
const SAME_PUT_MS = 100;

type TimelineEvent =
	| { kind: 'label'; at: string; id: number; name: string; added: boolean }
	| { kind: 'state'; at: string; id: number; closed: boolean };

/** Both event lists as one sequence, oldest first. */
export function timelineOf(
	labelEvents: readonly ApiLabelEvent[],
	stateEvents: readonly ApiStateEvent[]
): TimelineEvent[] {
	const events: TimelineEvent[] = [];
	for (const event of labelEvents) {
		if (event.label === null) continue;
		events.push({
			kind: 'label',
			at: event.created_at,
			id: event.id,
			name: event.label.name,
			added: event.action === 'add',
		});
	}
	for (const event of stateEvents) {
		events.push({ kind: 'state', at: event.created_at, id: event.id, closed: event.state === 'closed' });
	}
	return events.sort(
		(a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.kind === b.kind ? a.id - b.id : a.kind === 'label' ? -1 : 1)
	);
}

/**
 * The events grouped by the request that produced them: label events with the same instant are one PUT, and the state event of that
 * PUT (a little earlier) joins them; a state event with no label events near it is a group of its own. Oldest group first.
 */
function groupEvents(events: readonly TimelineEvent[]): TimelineEvent[][] {
	const clusters: Array<{ events: TimelineEvent[]; hasState: boolean }> = [];
	for (const event of events) {
		if (event.kind !== 'label') continue;
		const last = clusters.at(-1);
		if (last !== undefined && Date.parse(event.at) - Date.parse(last.events.at(-1)!.at) <= SAME_PUT_MS) {
			last.events.push(event);
		} else clusters.push({ events: [event], hasState: false });
	}
	const alone: TimelineEvent[][] = [];
	for (const event of events) {
		if (event.kind !== 'state') continue;
		const at = Date.parse(event.at);
		// The label events of the same PUT come after it (up to a second), else they came just before.
		const target =
			clusters.find(
				cluster =>
					!cluster.hasState &&
					Date.parse(cluster.events[0]!.at) - at >= -SAME_PUT_MS &&
					Date.parse(cluster.events[0]!.at) - at <= GROUP_WINDOW_MS
			) ??
			[...clusters]
				.reverse()
				.find(
					cluster =>
						!cluster.hasState &&
						at - Date.parse(cluster.events.at(-1)!.at) >= 0 &&
						at - Date.parse(cluster.events.at(-1)!.at) <= GROUP_WINDOW_MS
				);
		if (target === undefined) alone.push([event]);
		else {
			target.events.push(event);
			target.hasState = true;
		}
	}
	const order = (group: readonly TimelineEvent[]): number => Math.min(...group.map(event => Date.parse(event.at)));
	return [...clusters.map(cluster => cluster.events), ...alone]
		.map(group => [...group].sort((a, b) => events.indexOf(a) - events.indexOf(b)))
		.sort((a, b) => order(a) - order(b));
}

/**
 * The status history, rebuilt by replaying label and state events over the issue's life through the same status mapping as a read.
 * The first entry is the creation. States a replay passes through that no status maps (two status labels for a moment, while one is
 * swapped for another) are skipped. The last entry is always the status the issue has now.
 */
export function replayHistory(
	issue: ApiIssue,
	labelEvents: readonly ApiLabelEvent[],
	stateEvents: readonly ApiStateEvent[],
	ctx: MapContext,
	current: string
): TaskRecord['history'] {
	const createdAt = iso(issue.created_at);
	const state: Replay = { state: 'opened', labels: [] };
	const view = (): Parameters<StatusMapper['tryStatusOf']>[0] => ({
		iid: issue.iid,
		state: state.state,
		labels: state.labels,
	});
	const history: TaskRecord['history'] = [];
	const first = ctx.mapper.tryStatusOf(view());
	if (first !== undefined) history.push({ status: first, timestamp: createdAt });
	// The events one request produces are one change, judged after the last of them, so the status in between never shows in the
	// history.
	for (const group of groupEvents(timelineOf(labelEvents, stateEvents))) {
		for (const event of group) {
			if (event.kind === 'label') {
				state.labels = event.added
					? [...state.labels, event.name]
					: state.labels.filter(held => held !== event.name);
			} else state.state = event.closed ? 'closed' : 'opened';
		}
		const status = ctx.mapper.tryStatusOf(view());
		if (status === undefined || status === history.at(-1)?.status) continue;
		const timestamp = iso(group[0]!.at);
		// An issue created with its status label may show the label event right after the creation: inside the creation window it is
		// the creation status, not a change.
		if (history.length === 1 && Date.parse(timestamp) - Date.parse(createdAt) <= CREATION_WINDOW_MS) {
			history[0] = { status, timestamp: createdAt };
		} else history.push({ status, timestamp });
	}
	if (history.at(-1)?.status !== current) history.push({ status: current, timestamp: iso(issue.updated_at) });
	return history;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x27': "'" };

/** The text of a (system note) HTML fragment: tags dropped, the entities GitLab writes decoded. */
function plainText(html: string): string {
	return html
		.replace(/<[^>]*>/g, '')
		.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole);
}

/** What GitLab calls a native type -> the native issue_type value of the REST API. */
const NATIVE_OF_TYPE_NAME: Record<string, string> = { issue: 'issue', incident: 'incident', task: 'task' };

/**
 * The activity row of one SYSTEM note, or undefined for a note task does not report. Wording VERIFIED-LIVE (gitlab.com Free,
 * 2026-11-09): title (HTML with the two titles in <code class="idiff">), "changed the description" (no diff exists), "changed type to
 * **Incident**", "added #N as parent item" (on the child), "added #N as child item" (on the parent). The wording of a REMOVED parent or
 * child is NOT in the recording, so it is not parsed: like any other system note it becomes an 'other' row with its plain text.
 */
function noteActivity(note: ApiNote, ctx: MapContext): ActivityEntry {
	const at = iso(note.created_at);
	const body = note.body;
	const codes = [...body.matchAll(/<code[^>]*>([\s\S]*?)<\/code>/g)].map(match => plainText(match[1]!));
	if (/^<p>changed title from /.test(body) && codes.length === 2) {
		return { at, kind: 'title', oldValue: activityPreview(codes[0]!), newValue: activityPreview(codes[1]!) };
	}
	if (body === 'changed the description') {
		// GitLab keeps no previous text and sends no diff: the entry says that something changed, never what.
		return { at, kind: 'description', newValue: '(the description was changed on GitLab; GitLab keeps no diff)' };
	}
	const typed = /^changed type to \*\*(.+)\*\*$/.exec(body);
	if (typed !== null) {
		const native = NATIVE_OF_TYPE_NAME[typed[1]!.toLowerCase()];
		const mapped =
			native === undefined
				? undefined
				: Object.entries(ctx.settings.typeMap).find(
						([, rule]) => (rule.issueType as string | undefined) === native
					)?.[0];
		if (mapped !== undefined) return { at, kind: 'type', newValue: mapped };
		return { at, kind: 'other', field: 'type', newValue: `changed type to ${typed[1]!}` };
	}
	const parent = /^added #(\d+) as parent item$/.exec(body);
	if (parent !== null) return { at, kind: 'parent', newValue: parent[1]! };
	const child = /^added #(\d+) as child item$/.exec(body);
	if (child !== null) return { at, kind: 'child-added', target: child[1]!, inverse: true };
	return { at, kind: 'other', field: 'note', newValue: activityPreview(plainText(body)) };
}

/**
 * The activity rows of an issue (everything but status changes and comments), oldest first, in the vocabulary of the local log: the
 * label events that are not status labels, and the system notes (`notes`: title, description, type, hierarchy and the rest, see
 * noteActivity). A label event whose label was deleted since (`label: null`) is skipped, never guessed. Nobody is named as the author:
 * the log has no author.
 */
export function activityOf(
	labelEvents: readonly ApiLabelEvent[],
	ctx: MapContext,
	iid: number,
	notes: readonly ApiNote[] = []
): ActivityEntry[] {
	const rows: ActivityEntry[] = [];
	for (const event of labelEvents) {
		if (event.label === null) continue;
		const name = event.label.name;
		if (ctx.mapper.isStatusLabel(name)) continue;
		const at = iso(event.created_at);
		const added = event.action === 'add';
		if (isTypeLabel(name, ctx)) {
			const type = typeOfLabel(name, ctx);
			rows.push({ at, kind: 'type', ...(added ? { newValue: type } : { oldValue: type }) });
		} else if (isPriorityLabel(name, ctx.priority)) {
			// A label of a priority the project does not have is shown as written: the activity says what happened on GitLab.
			const priority = priorityOfLabel(name, ctx.priority) ?? name;
			rows.push({ at, kind: 'priority', ...(added ? { newValue: priority } : { oldValue: priority }) });
		} else if (isMetaLabel(name, ctx)) {
			// A meta label that cannot be read is reported when the issue itself is read; the activity just leaves it out.
			const parsed = tryReadBlock(() => parseMetaLabel(name, ctx, iid));
			const entry = parsed instanceof BackendDataError ? undefined : parsed;
			if (entry === undefined) continue;
			rows.push(
				added
					? { at, kind: 'meta-set', field: entry.key, newValue: entry.value }
					: { at, kind: 'meta-removed', field: entry.key, oldValue: entry.value }
			);
		} else {
			rows.push({
				at,
				kind: added ? 'label-added' : 'label-removed',
				...(added ? { newValue: name } : { oldValue: name }),
			});
		}
	}
	for (const note of notes) if (note.system) rows.push(noteActivity(note, ctx));
	// Stable: rows with the same instant keep their order (labels first, then notes).
	return rows.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
