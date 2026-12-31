import type { SetAssigneeOptions } from '@wadeck-app/task-core';
// The write path of the gitlab storage: every TaskBackend write as official REST calls, plus the GraphQL work item calls that
// GitLab Free offers for the hierarchy and the native Task type (gitlabWorkItems.ts).
//
// Checked against gitlab.com Free on 2026-11-09 (fixtures/live-conformance.json). Label names are compared EXACTLY (case sensitive on
// GitLab). No request ever sends `updated_at`: GitLab accepts it as a PUT parameter and SETS the stamp with it.
//
// How a write goes (design 1.6):
//  1. the issue is read again (a conditional GET) and compared with the caller's expectedRevision on the parts the write changes
//     (gitlabRevision.ts) -- GitLab documents no conditional write, so a short race remains between that read and the write, and
//     `task storage check` says so;
//  2. the write is a list of steps, sent one after the other; a failure after the first step is a PartialWriteError that says what
//     GitLab holds now and how to finish; a 5xx or a lost connection is never trusted either way: the issue is read again to see;
//  3. the record is read again and returned, so what the caller gets is what GitLab holds, not what was asked.
// Nothing here is silent: an operation GitLab cannot do is an UnsupportedByBackendError naming the fill that gives it (blockedBy: the paid tier).
import {
	BackendAuthError,
	BackendDataError,
	BackendLimitError,
	BackendRejectedError,
	BackendTimeoutError,
	BackendUnreachableError,
	CommentNotFoundError,
	LINK_TYPES,
	PartialWriteError,
	StaleRevisionError,
	TaskConflictError,
	TaskNotFoundError,
	TaskClaimedError,
	UnsupportedByBackendError,
	altOf,
	checkAttachments,
	composeCommentBody,
	normalizeAssignee,
	normalizeClaimRequest,
	normalizeCommentText,
	normalizePriority,
} from '@wadeck-app/task-core';
import type {
	BackendClaimInput,
	BackendClaimResult,
	BackendReleaseResult,
	ReleaseOptions,
	AddCommentOptions,
	BackendCommentChange,
	BackendCommentEdit,
	CommentAttachment,
	CreateTaskInput,
	LabelSyncReport,
	LinkType,
	VersionedRecord,
	WriteOptions,
} from '@wadeck-app/task-core';

import {
	planClaim,
	planClearAssignee,
	planRelease,
	planSetAssignee,
	withHolding,
} from '../../forge-common/taskFieldBlocks.js';
import { replaceManagedBlock } from '../../forge-common/managedBlock.js';
import type { BlockHolding } from '../../forge-common/managedBlock.js';
import { orphanNote, placeholderUrl, uploadAttachments } from './gitlabAttachments.js';
import { GitLabHttpError } from '../api/gitlabClient.js';
import type { ClientResponse } from '../api/gitlabClient.js';
import { wantedLabels } from '../mapping/gitlabLabels.js';
import {
	TOMBSTONE_LABEL,
	commentsOf,
	composeBody,
	isTombstone,
	labelNames,
	metaLabelName,
	metaLabelProblem,
	metaOf,
	parseMetaLabel,
	splitBody,
	statusOfIssue,
	typeOf,
	typeOfLabel,
} from '../mapping/gitlabMapping.js';
import type { MapContext } from '../mapping/gitlabMapping.js';
import { COMMENT_MAX, DESCRIPTION_MAX, LABELS_PER_ISSUE, labelProblem } from '../gitlabOptions.js';
import { HIERARCHY_DEPTH } from './gitlabWorkItems.js';
import { isPriorityLabel, labelOfPriority, priorityLabelsOf } from '../mapping/gitlabPriority.js';
import { FIELD_GROUPS, checkRevision, revisionOf } from '../mapping/gitlabRevision.js';
import type { FieldGroup } from '../mapping/gitlabRevision.js';
import type { StatusRepresentation } from '../mapping/gitlabStatusMapping.js';
import type { ApiIssue, ApiNote, ApiProjectLabel } from '../api/gitlabTypes.js';
import type { WriteHost } from './gitlabWriteHost.js';

type LabelKind = 'status' | 'type' | 'meta' | 'priority' | 'user' | 'deleted';

/** The colour and description a label created by `task labels sync` gets (GitLab needs a colour: `#RRGGBB`). */
const LABEL_STYLE: Record<LabelKind, { color: string; description?: string }> = {
	status: { color: '#1d76db', description: 'Task status (set by the task tool)' },
	type: { color: '#a2eeef', description: 'Task type (set by the task tool)' },
	meta: { color: '#d4c5f9', description: 'Task metadata (set by the task tool)' },
	priority: { color: '#fbca04', description: 'Task priority (set by the task tool)' },
	user: { color: '#ededed' },
	deleted: { color: '#b60205', description: 'Deleted task, hidden by the task tool' },
};

/** One call of a multi-call write. `description` is the past tense: it is shown as applied or as not applied. */
interface Step {
	description: string;
	run: () => Promise<unknown>;
	applied: (issue: ApiIssue) => boolean | Promise<boolean>;
	/** The command that finishes the job when this step is not applied. */
	repair?: string;
}

/** GitLab refuses a title longer than this (VERIFIED-LIVE: 256 characters answer 400 `title is too long (maximum is 255 characters)`). */
export const TITLE_MAX = 255;
// CRLF read as LF: how a text is compared with what GitLab holds.
const lf = (text: string): string => text.replace(/\r\n/g, '\n');
/** Label names are case sensitive on GitLab (VERIFIED-LIVE: `bug` and `Bug` are two labels). */
const eq = (a: string, b: string): boolean => a === b;
const has = (issue: ApiIssue, label: string): boolean => labelNames(issue).some(name => eq(name, label));
const isUnknownOutcome = (error: unknown): boolean =>
	error instanceof BackendUnreachableError || error instanceof BackendTimeoutError;
const stateOf = (issue: Pick<ApiIssue, 'state'>): 'open' | 'closed' => (issue.state === 'closed' ? 'closed' : 'open');

/** A line that starts with a slash and a letter is a quick action for GitLab (`/close`, `/label ~x`, `/duplicate #3`...). */
const QUICK_ACTION_LINE = /^[ \t]*\/[A-Za-z][^\s/]*(?:[ \t]|$)/m;

/**
 * A line that starts with a slash and a letter after a line break other than the one GitLab splits on (CR, VT, FF, NEL, the
 * Unicode line and paragraph separators): the one way a name written inside the one-line managed block could still start a line
 * with a quick action.
 */
const QUICK_LINE_AFTER_SEPARATOR = /(?:^|[\n\r\v\f\u0085\u2028\u2029])[ \t]*\/[A-Za-z]/;

/** The stable hint of the refusal of blockedBy / blocks: GitLab has them on its paid tiers only. */
const BLOCKED_BY_HINT = 'requires a paid GitLab tier, which task does not support';

export class GitLabWriter {
	constructor(private readonly host: WriteHost) {}

	private get map(): MapContext {
		return this.host.map;
	}

	private path(iid: number, tail = ''): string {
		return `${this.host.projectPath}/issues/${iid}${tail}`;
	}

	private fill(key: string): string | undefined {
		return this.host.fills[key]?.use;
	}

	private emulated(text: string): void {
		this.map.notice({ kind: 'emulated', text });
	}

	// ---------------------------------------------------------------- sending, translating

	private translate(error: unknown, operation: string, subject: string): unknown {
		if (!(error instanceof GitLabHttpError)) return error;
		const texts = [error.detail, ...error.errors].filter(text => text !== '').join('; ');
		const lower = texts.toLowerCase();
		if (error.status === 404) return new TaskNotFoundError(subject);
		// A validation error names its field: `title is too long (maximum is 255 characters)`, `description is too long (1 MiB)...`.
		const tooLong = error.errors.map(text => /^(\w+) is too long/.exec(text)).find(match => match !== null);
		if (tooLong !== undefined && tooLong !== null) {
			const field = tooLong[1]!;
			return new BackendLimitError(
				'gitlab',
				`${field} length`,
				field === 'description' ? DESCRIPTION_MAX : TITLE_MAX,
				`GitLab refused ${operation} on ${subject}: ${error.errors.join('; ')}. Shorten the ${field}.`
			);
		}
		if (/label/.test(lower) && /(too many|maximum|more than)/.test(lower) && /\d/.test(lower)) {
			return new BackendLimitError(
				'gitlab',
				'labels per issue',
				LABELS_PER_ISSUE,
				`An issue holds ${LABELS_PER_ISSUE} labels at most, statuses, types and metadata included; remove some with: task remove-label ${subject} <label>`
			);
		}
		return new BackendRejectedError(
			'gitlab',
			operation,
			`GitLab refused ${operation} on ${subject} (${error.status}${texts === '' ? '' : `: ${texts}`})`,
			'Nothing was changed by this call. Check the values against what GitLab accepts (names, lengths, the role of the token user).'
		);
	}

	private async send<T>(
		operation: string,
		subject: string,
		method: 'POST' | 'PUT' | 'DELETE',
		path: string,
		body?: unknown
	): Promise<ClientResponse<T>> {
		try {
			return await this.host.client.write<T>(method, path, body);
		} catch (error) {
			throw this.translate(error, operation, subject);
		}
	}

	/** A call whose "it is not there" answer is the wanted result (removing a link that is already gone). */
	private async sendTolerant(
		operation: string,
		subject: string,
		method: 'DELETE',
		path: string,
		body?: unknown
	): Promise<void> {
		try {
			await this.send(operation, subject, method, path, body);
		} catch (error) {
			if (!(error instanceof TaskNotFoundError)) throw error;
		}
	}

	// ---------------------------------------------------------------- reading before writing

	private async prepare(
		id: string,
		options: WriteOptions | undefined,
		groups: readonly FieldGroup[]
	): Promise<{ issue: ApiIssue }> {
		const { issue, response } = await this.host.loadIssue(id, { revalidate: true });
		void response;
		const expected = options?.expectedRevision;
		if (expected !== undefined) {
			const actual = revisionOf(issue, this.map);
			if (checkRevision(expected, actual, groups).length > 0) {
				throw new StaleRevisionError(String(issue.iid), expected, actual);
			}
		}
		return { issue };
	}

	private read(iid: number): Promise<VersionedRecord> {
		return this.host.readRecord(String(iid));
	}

	// ---------------------------------------------------------------- steps

	/**
	 * Sends the steps in order. A step refused for good, with nothing before it applied, is that error (nothing changed). Any other
	 * failure -- a refusal after a first step, or a call whose outcome is unknown (5xx, lost connection) -- is checked against a fresh
	 * read: a step that did apply counts, and a write that stopped halfway is a PartialWriteError with both lists.
	 */
	private async runSteps(
		operation: string,
		iid: number,
		steps: readonly Step[],
		alreadyApplied: readonly string[] = []
	): Promise<void> {
		for (let index = 0; index < steps.length; index++) {
			const step = steps[index]!;
			try {
				await step.run();
				continue;
			} catch (error) {
				const unknown = isUnknownOutcome(error);
				if (!unknown && index === 0 && alreadyApplied.length === 0) throw error;
				let current: ApiIssue | undefined;
				try {
					current = (await this.host.loadIssue(String(iid), { revalidate: true })).issue;
				} catch {
					current = undefined;
				}
				if (current !== undefined && unknown && (await step.applied(current))) continue;
				const applied = [...alreadyApplied, ...steps.slice(0, index).map(done => done.description)];
				if (applied.length === 0) throw error;
				const pending = steps.slice(index);
				const repairs = [
					...new Set(
						pending.map(todo => todo.repair).filter((repair): repair is string => repair !== undefined)
					),
				];
				throw new PartialWriteError({
					backendKind: 'gitlab',
					operation,
					taskId: String(iid),
					applied,
					notApplied: pending.map(todo => todo.description),
					hint:
						repairs.length > 0
							? `Finish it with: ${repairs.join(' ; ')} (what GitLab holds now: ${this.host.issueUrl(iid)})`
							: `Check the issue on GitLab and redo what is missing: ${this.host.issueUrl(iid)}`,
					cause: error,
				});
			}
		}
	}

	/** The labels of the issue after removing and adding some (a label is never twice, whatever its case). */
	private finalLabels(issue: ApiIssue, remove: readonly string[], add: readonly string[]): string[] {
		const kept = labelNames(issue).filter(name => !remove.some(gone => eq(gone, name)));
		for (const name of add) if (!kept.some(held => eq(held, name))) kept.push(name);
		return kept;
	}

	private labelsDone(issue: ApiIssue, remove: readonly string[], add: readonly string[]): boolean {
		return add.every(label => has(issue, label)) && remove.every(label => !has(issue, label));
	}

	private labelWords(remove: readonly string[], add: readonly string[]): string[] {
		const words: string[] = [];
		if (remove.length > 0) words.push(`removed the label${remove.length === 1 ? '' : 's'} ${remove.join(', ')}`);
		if (add.length > 0) words.push(`added the label${add.length === 1 ? '' : 's'} ${add.join(', ')}`);
		return words;
	}

	private notApplied(operation: string, iid: number, what: string, answer: ApiIssue): BackendDataError {
		return new BackendDataError(
			'gitlab',
			`issue #${iid}`,
			`GitLab did not apply ${what} on issue #${iid} (it answered state ${answer.state}, labels ${labelNames(answer).join(', ') || 'none'}) during ${operation}`,
			`Look at ${this.host.issueUrl(iid)}; the project may restrict who can change issues`
		);
	}

	/** GitLab answered 200 but kept another native type than the one asked: it ignores some types silently (VERIFIED-LIVE: test_case). */
	private typeIgnored(operation: string, iid: number, wanted: string, answer: ApiIssue): BackendRejectedError {
		return new BackendRejectedError(
			'gitlab',
			operation,
			`GitLab ignored the issue type "${wanted}" on issue #${iid} (it still answers "${answer.issue_type ?? 'unknown'}")`,
			wanted === 'test_case'
				? 'GitLab turns test_case into issue when creating and ignores it when updating: map the type to a label or to issueType incident / task in storage.options.typeMap.'
				: `Look at ${this.host.issueUrl(iid)}; the project may restrict who can change the type of an issue.`
		);
	}

	/** The count of labels the issue would hold must stay within the instance limit. */
	private checkLabelCount(iid: number, labels: readonly string[]): void {
		if (labels.length > LABELS_PER_ISSUE) {
			throw new BackendLimitError(
				'gitlab',
				'labels per issue',
				LABELS_PER_ISSUE,
				`Issue #${iid} would hold ${labels.length} labels; GitLab allows ${LABELS_PER_ISSUE}, statuses, types and metadata included. Remove some with: task remove-label ${iid} <label>`
			);
		}
	}

	/**
	 * One PUT that changes the whole label set (a swap: no moment has the old and the new label together or neither) and, with
	 * `extra`, other fields of the issue. The answer is checked.
	 */
	private labelSetStep(args: {
		operation: string;
		issue: ApiIssue;
		remove: readonly string[];
		add: readonly string[];
		extra?: Record<string, unknown>;
		extraDone?: (issue: ApiIssue) => boolean;
		extraWords?: string;
		repair?: string;
	}): Step[] {
		const { operation, issue, remove, add } = args;
		const iid = issue.iid;
		const extra = args.extra ?? {};
		const hasExtra = Object.keys(extra).length > 0;
		const labelsChange = remove.length + add.length > 0;
		if (!labelsChange && !hasExtra) return [];
		const extraDone = args.extraDone ?? ((): boolean => true);
		const final = this.finalLabels(issue, remove, add);
		if (labelsChange) this.checkLabelCount(iid, final);
		const words = [
			...this.labelWords(remove, add),
			...(hasExtra && args.extraWords !== undefined ? [args.extraWords] : []),
		];
		return [
			{
				description: words.join(' and '),
				run: async () => {
					const answer = (
						await this.send<ApiIssue>(operation, String(iid), 'PUT', this.path(iid), {
							...(labelsChange ? { labels: final.join(',') } : {}),
							...extra,
						})
					).body;
					const wantedType = extra['issue_type'];
					if (typeof wantedType === 'string' && answer.issue_type !== wantedType) {
						throw this.typeIgnored(operation, iid, wantedType, answer);
					}
					if (!this.labelsDone(answer, remove, add) || !extraDone(answer)) {
						throw this.notApplied(operation, iid, 'the change', answer);
					}
				},
				applied: current => this.labelsDone(current, remove, add) && extraDone(current),
				...(args.repair === undefined ? {} : { repair: args.repair }),
			},
		];
	}

	// ---------------------------------------------------------------- labels

	/** `task labels sync`: creates the labels the configuration needs, in the order of the config; never deletes or edits one. */
	async syncLabels(options: { dryRun?: boolean }): Promise<LabelSyncReport> {
		const dryRun = options.dryRun === true;
		const wanted = wantedLabels(this.host.settings, this.map.projectTypes, this.host.fills, this.map.priority);
		// include_ancestor_groups is true by default: a label of a parent group (is_project_label: false) counts as existing, and creating
		// it in the project would answer 409 (VERIFIED-LIVE). Names are compared exactly: `bug` and `Bug` are two labels.
		const present = await this.host.client.getAll<ApiProjectLabel>(`${this.host.projectPath}/labels`, {
			query: { per_page: this.host.settings.pageSize },
			revalidate: true,
		});
		const known = new Set(present.items.map(label => label.name));
		const created: string[] = [];
		const existing: string[] = [];
		for (const label of wanted) {
			if (known.has(label.name)) {
				existing.push(label.name);
				continue;
			}
			if (!dryRun) await this.createLabel(label.name, label.kind);
			created.push(label.name);
		}
		const notes: string[] = [];
		if (this.fill('meta') === 'labels') {
			const { metaPrefix } = this.map.settings;
			notes.push(
				`Labels ${metaPrefix}<key>=<value> are created when a value is set: their names depend on the data.`
			);
		}
		notes.push('Labels a user adds to a task are created by GitLab itself, with its default colour.');
		return { dryRun, wanted, created, existing, notes };
	}

	private async createLabel(name: string, kind: LabelKind): Promise<void> {
		const style = LABEL_STYLE[kind];
		try {
			await this.send('createLabel', name, 'POST', `${this.host.projectPath}/labels`, {
				name,
				color: style.color,
				...(style.description === undefined ? {} : { description: style.description }),
			});
		} catch (error) {
			// Created by someone else in the meantime: the label exists, which is all that is needed.
			const alreadyThere =
				error instanceof BackendRejectedError && /already exist|has already been taken/i.test(error.message);
			if (!alreadyThere) throw error;
		}
	}

	/** A label name GitLab would refuse, as the error to throw; undefined when it is fine. */
	private labelError(operation: string, name: string): Error | undefined {
		const problem = labelProblem(name);
		if (problem === undefined) return undefined;
		return new BackendRejectedError(
			'gitlab',
			operation,
			`GitLab does not accept the label ${problem}`,
			this.fill('meta') === 'labels'
				? 'Use another name (no comma, no space at either end); metadata that needs a comma belongs to "meta: body-block"'
				: 'Use another name (no comma, no space at either end)'
		);
	}

	private reservedLabel(operation: string, label: string, command: string, what: string): Error {
		return new BackendRejectedError(
			'gitlab',
			operation,
			`the label "${label}" is reserved: ${what}`,
			`Use ${command} instead of a label of that name`
		);
	}

	/** The refusal of a priority label (changed by set-priority only), shared by addLabel and removeLabel. */
	private priorityLabelRefusal(operation: string, label: string): Error {
		return this.reservedLabel(operation, label, 'task set-priority', 'it carries the priority of a task');
	}

	private reservedLabelError(operation: string, label: string): Error | undefined {
		const ctx = this.map;
		const use = (command: string, what: string): Error => this.reservedLabel(operation, label, command, what);
		if (ctx.mapper.isStatusLabel(label)) return use('task set-status', 'it carries the status of a task');
		if (typeOfLabel(label, ctx) !== undefined) return use('task set-type', 'it carries the type of a task');
		if (isPriorityLabel(label, ctx.priority)) return this.priorityLabelRefusal(operation, label);
		if (this.fill('meta') === 'labels' && label.startsWith(ctx.settings.metaPrefix)) {
			return use('task set-meta', 'it carries the metadata of a task');
		}
		if (label === TOMBSTONE_LABEL) return use('task delete', 'it marks a deleted task');
		return undefined;
	}

	async addLabel(id: string, label: string, options?: WriteOptions): Promise<VersionedRecord> {
		const error = this.labelError('addLabel', label) ?? this.reservedLabelError('addLabel', label);
		if (error !== undefined) throw error;
		const { issue } = await this.prepare(id, options, ['labels']);
		if (!has(issue, label)) {
			this.checkLabelCount(issue.iid, [...labelNames(issue), label]);
			await this.runSteps('addLabel', issue.iid, [
				{
					description: `added the label ${label}`,
					run: async () => {
						const answer = (
							await this.send<ApiIssue>('addLabel', String(issue.iid), 'PUT', this.path(issue.iid), {
								add_labels: label,
							})
						).body;
						if (!has(answer, label)) throw this.notApplied('addLabel', issue.iid, 'the label', answer);
					},
					applied: current => has(current, label),
				},
			]);
		}
		return this.read(issue.iid);
	}

	async removeLabel(id: string, label: string, options?: WriteOptions): Promise<VersionedRecord> {
		// A priority label is changed by set-priority / unset-priority: refused before any request, not skipped.
		if (isPriorityLabel(label, this.map.priority)) throw this.priorityLabelRefusal('removeLabel', label);
		const { issue } = await this.prepare(id, options, ['labels']);
		const held = labelNames(issue).find(name => eq(name, label));
		if (held !== undefined && !this.map.mapper.isStatusLabel(held) && typeOfLabel(held, this.map) === undefined) {
			await this.runSteps('removeLabel', issue.iid, [
				{
					description: `removed the label ${held}`,
					run: async () => {
						const answer = (
							await this.send<ApiIssue>('removeLabel', String(issue.iid), 'PUT', this.path(issue.iid), {
								remove_labels: held,
							})
						).body;
						if (has(answer, held)) throw this.notApplied('removeLabel', issue.iid, 'the removal', answer);
					},
					applied: current => !has(current, held),
				},
			]);
		}
		return this.read(issue.iid);
	}

	// ---------------------------------------------------------------- text guards

	/** A title GitLab would refuse (longer than 255 characters), refused before anything is sent. */
	private checkTitle(operation: string, title: string): void {
		const length = Array.from(title).length;
		if (length > TITLE_MAX) {
			throw new BackendLimitError(
				'gitlab',
				'title length',
				TITLE_MAX,
				`The title has ${length} characters; GitLab keeps ${TITLE_MAX} at most. Shorten it (${operation} sent nothing), the long text belongs in the description.`
			);
		}
	}

	/** Throws when GitLab would RUN something written in this text (a quick action), or when it is longer than GitLab keeps. */
	private checkText(
		operation: string,
		text: string,
		what: 'description' | 'comment',
		quickActions: boolean = true
	): void {
		const max = what === 'description' ? DESCRIPTION_MAX : COMMENT_MAX;
		if (text.length > max) {
			throw new BackendLimitError(
				'gitlab',
				`${what} length`,
				max,
				`The text has ${text.length} characters; GitLab keeps ${max} at most in a ${what}. Shorten it${what === 'description' ? ', or put the long text in a comment (task comment)' : ''}.`
			);
		}
		const line = quickActions ? QUICK_ACTION_LINE.exec(text) : null;
		if (line !== null) {
			throw new BackendRejectedError(
				'gitlab',
				operation,
				`GitLab runs a line that starts with a slash and a command word as a quick action (here "${line[0].trim().slice(0, 40)}"), which would change the issue instead of being kept as text`,
				'Nothing was sent. Rephrase so that no line of the text starts with "/" (put a word before it); which escape GitLab honours is not documented, so none is promised.'
			);
		}
	}

	// ---------------------------------------------------------------- create, status

	/** What GitLab must hold for a status; a status the statusMap lacks is an UnsupportedByBackendError (a safety net: the map is checked at load). */
	private representation(operation: string, status: string): StatusRepresentation {
		if (!this.map.mapper.knows(status)) {
			throw new UnsupportedByBackendError(
				'gitlab',
				operation,
				'status',
				`The status "${status}" is not mapped to GitLab: add it to storage.options.statusMap of the project config (state, and a label that tells it apart).`
			);
		}
		return this.map.mapper.representation(status);
	}

	async create(input: CreateTaskInput): Promise<VersionedRecord> {
		const rep = this.representation('create', input.status);
		this.checkTitle('create', input.title);
		// The parent is checked BEFORE anything is created: a refused parent must leave no issue behind.
		const parent = input.parentId === undefined ? undefined : await this.parentCandidate('create', input.parentId);
		const text = input.description?.trim() ?? '';
		const description = text === '' || text === input.title.trim() ? undefined : input.description!;
		if (description !== undefined) this.checkText('create', description, 'description');
		const created = (
			await this.send<ApiIssue>('create', 'new task', 'POST', `${this.host.projectPath}/issues`, {
				title: input.title,
				...(description === undefined ? {} : { description }),
				...(rep.label === undefined ? {} : { labels: rep.label }),
				// A child must be a native Task, which only the creation can give directly (an update refuses it).
				...(parent === undefined ? {} : { issue_type: 'task' }),
			})
		).body;
		const iid = created.iid;
		if (parent !== undefined && created.issue_type !== 'task') {
			throw new BackendRejectedError(
				'gitlab',
				'create',
				`GitLab created issue #${iid} but not as a Task (it answers "${created.issue_type ?? 'unknown'}"), so it cannot be the child of #${parent.iid}`,
				`The issue exists: ${this.host.issueUrl(iid)}. Delete it or leave it as a root task.`
			);
		}
		const steps: Step[] = [];
		if (parent !== undefined) steps.push(this.parentStep('create', created, parent));
		// GitLab has no state in the create call: a closed task is created, then closed.
		if (rep.state === 'closed') {
			steps.push({
				description: 'closed the issue',
				run: async () => {
					const answer = (
						await this.send<ApiIssue>('create', String(iid), 'PUT', this.path(iid), {
							state_event: 'close',
						})
					).body;
					if (stateOf(answer) !== 'closed') throw this.notApplied('create', iid, 'the closing', answer);
				},
				applied: current => stateOf(current) === 'closed',
				repair: `task set-status ${iid} ${input.status}`,
			});
		}
		await this.runSteps('create', iid, steps, [`created issue #${iid}`]);
		return this.read(iid);
	}

	async updateStatus(id: string, status: string, options?: WriteOptions): Promise<VersionedRecord> {
		const rep = this.representation('updateStatus', status);
		const { issue } = await this.prepare(id, options, ['status']);
		const iid = issue.iid;
		if (statusOfIssue(issue, this.map) === status) {
			throw new TaskConflictError(`Task "${iid}" is already in status "${status}"`);
		}
		const remove = labelNames(issue).filter(
			name => this.map.mapper.isStatusLabel(name) && (rep.label === undefined || !eq(name, rep.label))
		);
		const add = rep.label !== undefined && !has(issue, rep.label) ? [rep.label] : [];
		const stateChange = stateOf(issue) !== rep.state;
		const labelsChange = remove.length + add.length > 0;
		if (!stateChange && !labelsChange) return this.read(iid);
		const final = this.finalLabels(issue, remove, add);
		if (labelsChange) this.checkLabelCount(iid, final);
		const words = [
			...this.labelWords(remove, add),
			...(stateChange ? [rep.state === 'open' ? 'reopened the issue' : 'closed the issue'] : []),
		];
		const done = (current: ApiIssue): boolean =>
			(!stateChange || stateOf(current) === rep.state) && this.labelsDone(current, remove, add);
		// ONE PUT carries the state and the whole label set: no reader ever sees two status labels, nor the status of a half-done change.
		await this.runSteps('updateStatus', iid, [
			{
				description: words.join(' and '),
				run: async () => {
					const answer = (
						await this.send<ApiIssue>('updateStatus', String(iid), 'PUT', this.path(iid), {
							...(labelsChange ? { labels: final.join(',') } : {}),
							...(stateChange ? { state_event: rep.state === 'closed' ? 'close' : 'reopen' } : {}),
						})
					).body;
					if (!done(answer)) throw this.notApplied('updateStatus', iid, 'the change of status', answer);
				},
				applied: done,
				repair: `task set-status ${iid} ${status}`,
			},
		]);
		return this.read(iid);
	}

	// ---------------------------------------------------------------- text

	async setTitle(id: string, title: string, options?: WriteOptions): Promise<VersionedRecord> {
		this.checkTitle('setTitle', title);
		const { issue } = await this.prepare(id, options, ['title']);
		if (issue.title !== title) {
			await this.runSteps('setTitle', issue.iid, [
				{
					description: 'renamed the issue',
					run: () => this.send('setTitle', String(issue.iid), 'PUT', this.path(issue.iid), { title }),
					applied: current => current.title === title,
				},
			]);
		}
		return this.read(issue.iid);
	}

	async setDescription(id: string, description: string, options?: WriteOptions): Promise<VersionedRecord> {
		// Refused before any request: a line GitLab would run as a quick action, or a text over the limit.
		this.checkText('setDescription', description, 'description');
		const { issue } = await this.prepare(id, options, ['body']);
		const parts = splitBody(issue, this.map);
		// Like the local store: a description equal to the title is no description.
		const visible = description.trim() === issue.title.trim() ? '' : description;
		await this.writeBody(issue, 'setDescription', composeBody(visible, parts.blockData));
		return this.read(issue.iid);
	}

	/** One PUT of the description, skipped when it is already that text. */
	private async writeBody(
		issue: ApiIssue,
		operation: string,
		body: string,
		options: { textUnchanged?: boolean } = {}
	): Promise<void> {
		// A claim keeps the visible text as GitLab holds it: only the length is checked again, the block is checked by its caller.
		this.checkText(operation, body, 'description', options.textUnchanged !== true);
		if (lf(body) === lf(issue.description ?? '')) return;
		await this.runSteps(operation, issue.iid, [
			{
				description: 'wrote the description',
				run: () => this.send(operation, String(issue.iid), 'PUT', this.path(issue.iid), { description: body }),
				applied: current => lf(current.description ?? '') === lf(body),
			},
		]);
	}

	// ---------------------------------------------------------------- type
	//
	// A task type is a label, or (typeMap `issueType: incident`) the native Incident type. The native Task is NOT a task type: it is the
	// type of a hierarchy child, given only by create-with-parent and setParent (a task type never converts an issue to a Task).

	private typeLabelsHeld(issue: ApiIssue): string[] {
		return labelNames(issue).filter(name => typeOfLabel(name, this.map) !== undefined);
	}

	/** The native issue type the issue holds when a task type is mapped to it (`incident`), else undefined. */
	private nativeTypeHeld(issue: ApiIssue): string | undefined {
		const native = issue.issue_type;
		if (native === undefined) return undefined;
		return Object.values(this.map.settings.typeMap).some(rule => (rule.issueType as string | undefined) === native)
			? native
			: undefined;
	}

	/**
	 * The steps that give an issue the native type `target` (undefined: leave it) together with a change of labels: Issue and Incident
	 * are exchanged by the REST update in ONE PUT with the labels. Verified: the type GitLab answers must be the one asked (it ignores
	 * some silently). A native Task is never converted here (it is a hierarchy child).
	 */
	private typeSteps(args: {
		operation: string;
		issue: ApiIssue;
		remove: readonly string[];
		add: readonly string[];
		target: 'issue' | 'incident' | undefined;
	}): Step[] {
		const { operation, issue, remove, add } = args;
		const held = issue.issue_type ?? 'issue';
		const target = args.target === undefined || args.target === held ? undefined : args.target;
		if (target !== undefined && held === 'task') {
			throw new BackendRejectedError(
				'gitlab',
				operation,
				`issue #${issue.iid} is a native Task (the type of a hierarchy child), which cannot become ${target === 'incident' ? 'an Incident' : 'an Issue'} through a task type`,
				'Give the task a label type instead (a type without issueType in storage.options.typeMap).'
			);
		}
		return this.labelSetStep({
			operation,
			issue,
			remove,
			add,
			...(target === undefined
				? {}
				: {
						extra: { issue_type: target },
						extraDone: (current: ApiIssue) => current.issue_type === target,
						extraWords: `set the issue type ${target}`,
					}),
		});
	}

	/** The native type a task type is mapped to, refused with the verified reason when GitLab cannot give it. */
	private nativeOfRule(operation: string, type: string, issueType: string): 'incident' {
		if (issueType === 'incident') return issueType;
		throw new BackendRejectedError(
			'gitlab',
			operation,
			`The type "${type}" is mapped to the native issue type "${issueType}", which a task type cannot use`,
			issueType === 'task'
				? 'The native Task is the type of a hierarchy child, not a task type: map the type to a label (typeMap.<type>.label) instead.'
				: 'GitLab turns test_case into issue when creating and ignores it when updating (verified). Map the type to a label, or to issueType incident, in storage.options.typeMap.'
		);
	}

	async setType(id: string, type: string, options?: WriteOptions): Promise<VersionedRecord> {
		const { typeMap, typePrefix } = this.map.settings;
		const rule = Object.hasOwn(typeMap, type) ? typeMap[type] : undefined;
		const wanted = rule?.issueType === undefined ? undefined : this.nativeOfRule('setType', type, rule.issueType);
		const label = wanted !== undefined ? undefined : (rule?.label ?? `${typePrefix}${type}`);
		if (label !== undefined) {
			const problem = labelProblem(label);
			if (problem !== undefined) {
				throw new BackendRejectedError(
					'gitlab',
					'setType',
					`The type "${type}" needs the label ${problem}`,
					'Give the type another name, set storage.options.typePrefix to another prefix, or map it in storage.options.typeMap.'
				);
			}
		}
		const { issue } = await this.prepare(id, options, ['type']);
		if (typeOf(issue, this.map) === type) return this.read(issue.iid);
		// A type kept as a label frees the Incident another task type held (an Issue is the neutral one); a Task stays what it is.
		const target = wanted ?? (this.nativeTypeHeld(issue) !== undefined ? 'issue' : undefined);
		const steps = this.typeSteps({
			operation: 'setType',
			issue,
			remove: this.typeLabelsHeld(issue).filter(held => label === undefined || !eq(held, label)),
			add: label !== undefined && !has(issue, label) ? [label] : [],
			target,
		});
		await this.runSteps('setType', issue.iid, steps);
		return this.read(issue.iid);
	}

	async clearType(id: string, options?: WriteOptions): Promise<VersionedRecord> {
		const { issue } = await this.prepare(id, options, ['type']);
		const steps = this.typeSteps({
			operation: 'clearType',
			issue,
			remove: this.typeLabelsHeld(issue),
			add: [],
			target: this.nativeTypeHeld(issue) === undefined ? undefined : 'issue',
		});
		await this.runSteps('clearType', issue.iid, steps);
		return this.read(issue.iid);
	}

	// ---------------------------------------------------------------- meta

	private metaUnsupported(operation: string): UnsupportedByBackendError {
		return new UnsupportedByBackendError(
			'gitlab',
			operation,
			'meta',
			`A GitLab issue has no metadata. Declare where task keeps it, in storage.options.fills of the project config: "meta: labels" (one label per key: ${this.map.settings.metaPrefix}<key>=<value>; exact) or "meta: { use: body-block, fidelity: degrade }" (a hidden block in the description, approximate: someone editing the description on GitLab can overwrite it).`
		);
	}

	private metaLabelsOfKey(issue: ApiIssue, key: string): string[] {
		return labelNames(issue).filter(name => parseMetaLabel(name, this.map, issue.iid)?.key === key);
	}

	async setMeta(id: string, key: string, value: string, options?: WriteOptions): Promise<VersionedRecord> {
		const mode = this.fill('meta');
		if (mode !== 'labels' && mode !== 'body-block') throw this.metaUnsupported('setMeta');
		if (mode === 'labels') {
			const problem = metaLabelProblem(key, value);
			if (problem !== undefined) {
				throw new BackendRejectedError(
					'gitlab',
					'setMeta',
					`the meta ${key} cannot be a label: ${problem}`,
					'Declare "meta: body-block" in storage.options.fills, which accepts any text'
				);
			}
			const bad = labelProblem(metaLabelName(key, value, this.map));
			if (bad !== undefined) {
				throw new BackendRejectedError(
					'gitlab',
					'setMeta',
					`the meta ${key} cannot be a label: ${bad}`,
					'Declare "meta: body-block" in storage.options.fills, which accepts any text'
				);
			}
		}
		const { issue } = await this.prepare(id, options, ['meta']);
		const iid = issue.iid;
		const currentMeta = metaOf(issue, this.map);
		if (currentMeta !== undefined && Object.hasOwn(currentMeta, key) && currentMeta[key] === value) {
			return this.read(iid);
		}
		if (mode === 'labels') {
			const label = metaLabelName(key, value, this.map);
			const steps = this.labelSetStep({
				operation: 'setMeta',
				issue,
				remove: this.metaLabelsOfKey(issue, key),
				add: [label],
			});
			await this.runSteps('setMeta', iid, steps);
		} else {
			const parts = splitBody(issue, this.map);
			const meta = { ...(parts.blockMeta ?? {}), [key]: value };
			await this.writeBody(
				issue,
				'setMeta',
				composeBody(parts.visibleText, { ...(parts.blockData ?? {}), meta })
			);
			this.emulated(
				'meta is emulated: it is kept in a hidden block of the description of the issues (fills.meta: body-block, accepted with fidelity: degrade); editing the description on GitLab can overwrite it'
			);
		}
		return this.read(iid);
	}

	async removeMeta(id: string, key: string, options?: WriteOptions): Promise<VersionedRecord> {
		const mode = this.fill('meta');
		if (mode !== 'labels' && mode !== 'body-block') throw this.metaUnsupported('removeMeta');
		const { issue } = await this.prepare(id, options, ['meta']);
		const iid = issue.iid;
		if (!Object.hasOwn(metaOf(issue, this.map) ?? {}, key)) return this.read(iid);
		if (mode === 'labels') {
			const steps = this.labelSetStep({
				operation: 'removeMeta',
				issue,
				remove: this.metaLabelsOfKey(issue, key),
				add: [],
			});
			await this.runSteps('removeMeta', iid, steps);
		} else {
			const parts = splitBody(issue, this.map);
			const meta = { ...(parts.blockMeta ?? {}) };
			delete meta[key];
			const data: Record<string, unknown> = { ...(parts.blockData ?? {}) };
			if (Object.keys(meta).length === 0) delete data['meta'];
			else data['meta'] = meta;
			await this.writeBody(issue, 'removeMeta', composeBody(parts.visibleText, data));
			this.emulated(
				'meta is emulated: it is kept in a hidden block of the description of the issues (fills.meta: body-block, accepted with fidelity: degrade); editing the description on GitLab can overwrite it'
			);
		}
		return this.read(iid);
	}

	// ---------------------------------------------------------------- priority
	//
	// GitLab Free has no priority field: a task priority is ALWAYS a label (priorityPrefix + name, or a name of priorityMap), swapped in
	// ONE PUT of the whole label set, so no reader sees two priority labels or none in between.

	/** The label of a priority, refused before any request when GitLab would refuse it. */
	private priorityLabel(wanted: string): string {
		const label = labelOfPriority(wanted, this.map.priority);
		const problem = labelProblem(label);
		if (problem !== undefined) {
			throw new BackendRejectedError(
				'gitlab',
				'setPriority',
				`The priority "${wanted}" needs the label ${problem}`,
				'Give the priority a name GitLab accepts as a label (no comma, no space at either end), or map it in storage.options.priorityMap.'
			);
		}
		return label;
	}

	async setPriority(id: string, priority: string, options?: WriteOptions): Promise<VersionedRecord> {
		const wanted = normalizePriority(priority, this.map.priority.priorities);
		const label = this.priorityLabel(wanted);
		const { issue } = await this.prepare(id, options, ['priority']);
		const stray = priorityLabelsOf(labelNames(issue), this.map.priority);
		if (stray.length === 1 && eq(stray[0]!, label)) return this.read(issue.iid);
		const steps = this.labelSetStep({
			operation: 'setPriority',
			issue,
			remove: stray.filter(held => !eq(held, label)),
			add: has(issue, label) ? [] : [label],
			repair: `task set-priority ${issue.iid} ${wanted}`,
		});
		await this.runSteps('setPriority', issue.iid, steps);
		return this.read(issue.iid);
	}

	async clearPriority(id: string, options?: WriteOptions): Promise<VersionedRecord> {
		const { issue } = await this.prepare(id, options, ['priority']);
		const steps = this.labelSetStep({
			operation: 'clearPriority',
			issue,
			remove: priorityLabelsOf(labelNames(issue), this.map.priority),
			add: [],
			repair: `task unset-priority ${issue.iid}`,
		});
		await this.runSteps('clearPriority', issue.iid, steps);
		return this.read(issue.iid);
	}

	// ---------------------------------------------------------------- assignee and claim

	/**
	 * The one write of an assignee or a claim: the `claim` key of the managed block of the description (the other keys and the visible
	 * text are kept), in ONE PUT of the description. GitLab has no field for a worker name that is not a user of the instance. The block
	 * is ONE line starting with `<!--` (JSON never holds a raw newline), so GitLab never takes it for a quick action; a name that could
	 * still start a line with a slash (a Unicode line separator) is refused before any request. The visible text is not touched (no
	 * trim, no line-ending change) and not checked again: it is what GitLab already holds.
	 */
	private async writeClaim(
		issue: ApiIssue,
		operation: string,
		parts: ReturnType<typeof splitBody>,
		holding: BlockHolding
	): Promise<void> {
		const data = withHolding(parts.blockData, holding);
		// Only the managed block is replaced in the raw description: every other byte of the text stays as GitLab holds it.
		const body = replaceManagedBlock(issue.description ?? '', data);
		const line = QUICK_LINE_AFTER_SEPARATOR.exec(replaceManagedBlock('', data));
		if (line !== null) {
			throw new BackendRejectedError(
				'gitlab',
				operation,
				`the name "${holding.assignee ?? ''}" would put a line that starts with a slash and a command word ("${line[0].trim().slice(0, 40)}") in the description, which GitLab would run as a quick action`,
				'Nothing was sent. Use an assignee name without line separators (the name is one line of plain text).'
			);
		}
		await this.writeBody(issue, operation, body, { textUnchanged: true });
	}

	/**
	 * A name GitLab could take for a quick action once written in the block: a line separator (CR, VT, FF, NEL, the Unicode line and
	 * paragraph separators) followed by a slash and a command word. Refused before any request, with the way out.
	 */
	private refuseUnsafeAssignee(operation: string, assignee: string): void {
		const line = QUICK_LINE_AFTER_SEPARATOR.exec(`<!--${assignee}`);
		if (line === null) return;
		throw new BackendRejectedError(
			'gitlab',
			operation,
			`the assignee "${JSON.stringify(assignee).slice(1, -1)}" holds a line break followed by a slash and a command word, which GitLab would run as a quick action once it is written in the description`,
			'Nothing was sent. Use an assignee name on one line of plain text (a slash inside the name is fine, a line break is not).'
		);
	}

	/**
	 * GitLab has no conditional write: two workers can both pass the check and both PUT, the last description wins. The record read
	 * after the write says who holds the issue; a caller whose claim is not the one held is told so, never answered "claimed". The last
	 * write wins: a worker that reads back after the winner's write is told, the first writer is not (CLAUDE.md); a dispatcher that
	 * needs a hard guarantee keeps its own lock.
	 */
	private async verifyClaim(
		iid: number,
		wrote: { assignee: string; claimUntil: string } | undefined,
		onHeld: (held: { assignee: string; claimUntil?: string }) => Error
	): Promise<VersionedRecord> {
		const record = await this.read(iid);
		const held = record.assignee;
		const same =
			wrote === undefined
				? held === undefined
				: held === wrote.assignee && record.claimUntil === wrote.claimUntil;
		if (same) return record;
		if (held !== undefined) {
			throw onHeld({
				assignee: held,
				...(record.claimUntil === undefined ? {} : { claimUntil: record.claimUntil }),
			});
		}
		throw new TaskConflictError(
			`Task "${iid}" was changed by someone else while the claim was written: nobody holds it now; nothing is claimed. Run the command again.`
		);
	}

	/** A release or a clear that another worker's claim overwrote: a race to report, not a refusal (the caller's write DID go through). */
	private releaseRace(iid: number, holder: string): TaskConflictError {
		return new TaskConflictError(
			`Task "${iid}" was claimed by "${holder}" while you were releasing it: their write came after yours and now stands. Check with task show, then release again if the claim should go.`
		);
	}

	private claimRefusal(iid: number, requestedBy: string): (held: { assignee: string; claimUntil?: string }) => Error {
		return held => {
			const until = held.claimUntil ?? 'no lease end';
			const remaining = held.claimUntil === undefined ? 0 : Math.max(0, Date.parse(held.claimUntil) - Date.now());
			return new TaskClaimedError(String(iid), held.assignee, until, remaining, held.assignee === requestedBy);
		};
	}

	/** The record read after a write of the assignee must hold it: GitLab has no conditional write. */
	private async verifyAssignee(iid: number, wanted: string | undefined): Promise<VersionedRecord> {
		const record = await this.read(iid);
		if (record.assignee === wanted && record.claimUntil === undefined) return record;
		throw new TaskConflictError(
			`Task "${iid}" was changed by someone else while the assignee was written: check with task show, then run the command again.`
		);
	}

	async setAssignee(id: string, assignee: string, options?: SetAssigneeOptions): Promise<VersionedRecord> {
		this.refuseUnsafeAssignee('setAssignee', normalizeAssignee(assignee));
		const { issue } = await this.prepare(id, options, ['claim']);
		const parts = splitBody(issue, this.map);
		// Optimistic like every write here: compared with what was just read.
		const plan = planSetAssignee(String(issue.iid), parts, assignee, new Date().toISOString(), options);
		if (!plan.changed) return this.read(issue.iid);
		await this.writeClaim(issue, 'setAssignee', parts, plan.holding);
		return this.verifyAssignee(issue.iid, plan.holding.assignee);
	}

	async clearAssignee(id: string, options?: WriteOptions): Promise<VersionedRecord> {
		const { issue } = await this.prepare(id, options, ['claim']);
		const parts = splitBody(issue, this.map);
		const plan = planClearAssignee(String(issue.iid), parts, new Date().toISOString());
		if (!plan.changed) return this.read(issue.iid);
		await this.writeClaim(issue, 'clearAssignee', parts, plan.holding);
		return this.verifyAssignee(issue.iid, undefined);
	}

	async claim(id: string, input: BackendClaimInput): Promise<Omit<BackendClaimResult, 'eventsBy'>> {
		// A bad request is refused before GitLab is asked anything.
		this.refuseUnsafeAssignee('claim', normalizeClaimRequest(input).claimedBy);
		const { issue } = await this.prepare(
			id,
			input.expectedRevision === undefined ? undefined : { expectedRevision: input.expectedRevision },
			['claim']
		);
		const parts = splitBody(issue, this.map);
		const plan = planClaim(String(issue.iid), parts, input);
		await this.writeClaim(issue, 'claim', parts, plan.holding);
		return {
			task: await this.verifyClaim(issue.iid, plan.wrote, this.claimRefusal(issue.iid, plan.wrote.assignee)),
			outcome: plan.outcome,
			...(plan.previousAssignee === undefined ? {} : { previousAssignee: plan.previousAssignee }),
			...(plan.takeoverReason === undefined ? {} : { takeoverReason: plan.takeoverReason }),
		};
	}

	async release(id: string, options: ReleaseOptions = {}): Promise<Omit<BackendReleaseResult, 'eventsBy'>> {
		if (options.claimedBy !== undefined) normalizeAssignee(options.claimedBy);
		const { issue } = await this.prepare(
			id,
			options.expectedRevision === undefined ? undefined : { expectedRevision: options.expectedRevision },
			['claim']
		);
		const parts = splitBody(issue, this.map);
		const { previousAssignee, holding } = planRelease(String(issue.iid), parts, new Date().toISOString(), options);
		await this.writeClaim(issue, 'release', parts, holding);
		const task = await this.verifyClaim(issue.iid, undefined, held => this.releaseRace(issue.iid, held.assignee));
		return { task, previousAssignee };
	}

	// ---------------------------------------------------------------- hierarchy
	//
	// GitLab Free (VERIFIED-LIVE, 2026-11-09): a parent is an Issue or an Incident, a child is a native Task, so a hierarchy has two
	// levels. Everything goes through GraphQL work items (gitlabWorkItems.ts). Rules, in the order they are checked:
	//   - a task is not its own parent, and not the parent of one of its ancestors (TaskConflictError, "cycle");
	//   - the parent must not be a child itself, nor a native Task (BackendLimitError "hierarchy depth" / BackendRejectedError);
	//   - the child must not have children of its own (BackendLimitError "hierarchy depth");
	//   - an Incident cannot become a child (BackendRejectedError: converting it would silently drop its type);
	//   - an Issue is converted to a native Task first (workItemConvert), then attached.

	private async loadParent(parentId: string): Promise<ApiIssue> {
		const parent = (await this.host.loadIssue(parentId, { revalidate: false })).issue;
		// A tombstone is a deleted task: it cannot be a parent.
		if (isTombstone(parent)) throw new TaskNotFoundError(parentId);
		return parent;
	}

	private requireCanParent(operation: string, parent: ApiIssue): void {
		if (parent.issue_type === 'task') {
			throw new BackendRejectedError(
				'gitlab',
				operation,
				`issue #${parent.iid} is a native Task, and GitLab does not let a Task have child items`,
				'GitLab Free only lets an Issue or an Incident be a parent (and only a native Task a child): pick a parent that is not itself a child.'
			);
		}
	}

	/** The issue a new child goes under: it must exist and be able to parent (an Issue or an Incident). */
	private async parentCandidate(operation: string, parentId: string): Promise<ApiIssue> {
		const parent = await this.loadParent(parentId);
		this.requireCanParent(operation, parent);
		return parent;
	}

	/** The step that attaches `child` to `parent`, repairable by hand. */
	private parentStep(operation: string, child: ApiIssue, parent: ApiIssue): Step {
		return {
			description: `set the parent #${parent.iid}`,
			run: () => this.host.workItems.setParent(child, parent, operation),
			applied: async () => (await this.host.workItems.read(child)).parentIid === parent.iid,
			repair: `task set-parent ${child.iid} ${parent.iid}`,
		};
	}

	async setParent(id: string, parentId: string, options?: WriteOptions): Promise<VersionedRecord> {
		const { issue: child } = await this.prepare(id, options, ['type']);
		const parent = await this.loadParent(parentId);
		const childRef = String(child.iid);
		const parentRef = String(parent.iid);
		if (child.iid === parent.iid) throw new TaskConflictError(`Task "${childRef}" cannot be its own parent`);
		const ofChild = await this.host.workItems.read(child);
		const ofParent = await this.host.workItems.read(parent);
		if (ofChild.parentIid === parent.iid) return this.read(child.iid);
		// A cycle: the new parent is below the task (with two levels, the parent is the task's child).
		if (ofParent.parentIid === child.iid || ofChild.childIids.includes(parent.iid)) {
			throw new TaskConflictError(
				`Cannot set parent of "${childRef}" to "${parentRef}": it would create a cycle (${childRef} -> ${parentRef} -> ${childRef}); "${parentRef}" is a descendant of "${childRef}"`
			);
		}
		const depth = (why: string): BackendLimitError =>
			new BackendLimitError(
				'gitlab',
				'hierarchy depth',
				HIERARCHY_DEPTH,
				`${why}. GitLab Free has two levels: an Issue (or Incident) and its native Tasks. Detach the task first: task remove-parent <id>.`
			);
		if (ofParent.parentIid !== undefined) {
			throw depth(`#${parentRef} is already a child of #${ofParent.parentIid}, so it cannot have children`);
		}
		this.requireCanParent('setParent', parent);
		if (ofChild.childIids.length > 0) {
			throw depth(
				`#${childRef} has child items (${ofChild.childIids.map(iid => `#${iid}`).join(', ')}), so it cannot become a child`
			);
		}
		if (child.issue_type === 'incident') {
			throw new BackendRejectedError(
				'gitlab',
				'setParent',
				`issue #${childRef} is an Incident, and GitLab only lets a native Task be a child (converting it would drop its type)`,
				`Give it another type first (task set-type ${childRef} <type>), or create a new task under #${parentRef}.`
			);
		}
		if (child.issue_type !== undefined && child.issue_type !== 'issue' && child.issue_type !== 'task') {
			throw new BackendRejectedError(
				'gitlab',
				'setParent',
				`issue #${childRef} has the native type "${child.issue_type}", which cannot be a child item`,
				'Only a native Task can be the child of an Issue or an Incident.'
			);
		}
		const steps: Step[] = [];
		// An Issue becomes a native Task first (first step: a refusal leaves everything as it was). It stays a Task if detached later.
		if (child.issue_type !== 'task') {
			steps.push({
				description: 'converted the issue to a native Task (GitLab only lets a Task be a child)',
				run: async () => {
					await this.host.workItems.convert(child, 'task', 'setParent');
					const after = (await this.host.loadIssue(childRef, { revalidate: true })).issue;
					if (after.issue_type !== 'task') throw this.typeIgnored('setParent', child.iid, 'task', after);
				},
				applied: current => current.issue_type === 'task',
				repair: `task set-parent ${childRef} ${parentRef}`,
			});
		}
		steps.push(this.parentStep('setParent', child, parent));
		await this.runSteps('setParent', child.iid, steps);
		return this.read(child.iid);
	}

	/**
	 * Detaches the task from its parent. The task keeps the native type Task it needed to be a child (GitLab refuses to convert it back
	 * through the REST API, and a Task works as a root): the type is not touched.
	 */
	async removeParent(id: string, options?: WriteOptions): Promise<VersionedRecord> {
		const { issue } = await this.prepare(id, options, []);
		const { parentIid } = await this.host.workItems.read(issue);
		if (parentIid === undefined) throw new TaskConflictError(`Task "${issue.iid}" has no parent`);
		await this.runSteps('removeParent', issue.iid, [
			{
				description: `detached the issue from #${parentIid}`,
				run: () => this.host.workItems.setParent(issue, null, 'removeParent'),
				applied: async () => (await this.host.workItems.read(issue)).parentIid === undefined,
			},
		]);
		return this.read(issue.iid);
	}

	// ---------------------------------------------------------------- links

	private requireLinkType(type: string): LinkType {
		if (!(LINK_TYPES as readonly string[]).includes(type)) {
			throw new Error(`Unknown link type "${type}". Valid types: ${LINK_TYPES.join(', ')}`);
		}
		return type as LinkType;
	}

	private blockedByUnsupported(operation: string): UnsupportedByBackendError {
		return new UnsupportedByBackendError('gitlab', operation, 'linkTypes', BLOCKED_BY_HINT);
	}

	private blockLinkUnsupported(type: 'duplicateOf' | 'causedBy', operation: string): UnsupportedByBackendError {
		return new UnsupportedByBackendError(
			'gitlab',
			operation,
			'linkTypes',
			`GitLab has no "${type}" relation. To store it, declare in storage.options.fills of the project config: "linkTypes.${type}: { use: relate-block, fidelity: degrade }" -- task then writes the link in a hidden block of the issue description and adds a plain "relates to" link, which GitLab shows (approximate: the type lives in the block only).`
		);
	}

	async addLink(id: string, type: LinkType, targetId: string, options?: WriteOptions): Promise<VersionedRecord> {
		this.requireLinkType(type);
		if (type === 'duplicateOf' || type === 'causedBy') return this.addBlockLink(type, id, targetId, options);
		// blockedBy needs the blocks / is_blocked_by links of a paid tier: refused before any request.
		await Promise.resolve();
		throw this.blockedByUnsupported('addLink');
	}

	private async targetOf(issue: ApiIssue, targetId: string, source: string): Promise<{ issue: ApiIssue }> {
		const loaded = await this.host.loadIssue(targetId, { revalidate: false });
		if (loaded.issue.iid === issue.iid) throw new TaskConflictError(`Task "${source}" cannot be linked to itself`);
		return loaded;
	}

	async removeLink(id: string, type: LinkType, targetId: string, options?: WriteOptions): Promise<VersionedRecord> {
		this.requireLinkType(type);
		if (type === 'duplicateOf' || type === 'causedBy') return this.removeBlockLink(type, id, targetId, options);
		await Promise.resolve();
		throw this.blockedByUnsupported('removeLink');
	}

	// ---- duplicateOf and causedBy (fill: relate-block)

	private requireBlockFill(type: 'duplicateOf' | 'causedBy', operation: string): void {
		if (this.fill(`linkTypes.${type}`) !== 'relate-block') throw this.blockLinkUnsupported(type, operation);
	}

	private linksOfBlock(data: Record<string, unknown> | undefined): Array<{ type?: unknown; target?: unknown }> {
		return Array.isArray(data?.['links']) ? (data['links'] as Array<{ type?: unknown; target?: unknown }>) : [];
	}

	/** The targets the block links of an issue name, of one type; an unreadable block counts as none (it is reported when read). */
	private blockTargets(issue: ApiIssue, type: 'duplicateOf' | 'causedBy'): string[] {
		try {
			return splitBody(issue, this.map)
				.blockLinks.filter(link => link.type === type)
				.map(link => link.target);
		} catch (error) {
			if (error instanceof BackendDataError) return [];
			throw error;
		}
	}

	private async addBlockLink(
		type: 'duplicateOf' | 'causedBy',
		id: string,
		targetId: string,
		options?: WriteOptions
	): Promise<VersionedRecord> {
		this.requireBlockFill(type, 'addLink');
		const { issue } = await this.prepare(id, options, ['links']);
		const source = String(issue.iid);
		const target = (await this.targetOf(issue, targetId, source)).issue;
		const targetRef = String(target.iid);
		const parts = splitBody(issue, this.map);
		const held = parts.blockLinks.filter(link => link.type === type).map(link => link.target);
		if (held.includes(targetRef)) throw new TaskConflictError(`Task "${source}" is already ${type} "${targetRef}"`);
		if (type === 'duplicateOf' && held.length > 0) {
			throw new TaskConflictError(
				`Task "${source}" is already a duplicateOf of "${held[0]}". Run: task unlink ${source} duplicateOf ${held[0]} first`
			);
		}
		// A cycle: following the same kind of link from the target must not come back to the source.
		const { issues } = await this.host.issuesAll();
		const byIid = new Map(issues.map(other => [String(other.iid), other]));
		const path = [source, targetRef];
		const visited = new Set<string>([targetRef]);
		const pending = [targetRef];
		while (pending.length > 0) {
			const at = pending.pop()!;
			const node = at === targetRef ? target : byIid.get(at);
			if (node === undefined) continue;
			for (const next of this.blockTargets(node, type)) {
				if (next === source) {
					throw new TaskConflictError(
						`Cannot link "${source}" ${type} "${targetRef}": it would create a cycle (${[
							...path,
							at === targetRef ? undefined : at,
							source,
						]
							.filter((part): part is string => part !== undefined)
							.join(' -> ')})`
					);
				}
				if (!visited.has(next)) {
					visited.add(next);
					pending.push(next);
				}
			}
		}
		const links = [...this.linksOfBlock(parts.blockData), { type, target: targetRef }];
		const body = composeBody(parts.visibleText, { ...(parts.blockData ?? {}), links });
		this.checkText('addLink', body, 'description');
		const repair = `task link ${source} ${type} ${targetRef}`;
		const related = (await this.host.linked(issue)).some(item => item.iid === target.iid);
		const steps: Step[] = [
			{
				description: `wrote the ${type} entry in the description`,
				run: () => this.send('addLink', source, 'PUT', this.path(issue.iid), { description: body }),
				applied: current => this.blockTargets(current, type).includes(targetRef),
				repair,
			},
		];
		if (!related) {
			steps.push({
				description: `added the link "relates to" #${targetRef}`,
				run: () =>
					this.send('addLink', source, 'POST', this.path(issue.iid, '/links'), {
						target_project_id: issue.project_id,
						target_issue_iid: target.iid,
						link_type: 'relates_to',
					}),
				applied: async current => (await this.host.linked(current)).some(item => item.iid === target.iid),
				repair,
			});
		}
		await this.runSteps('addLink', issue.iid, steps);
		this.emulated(
			`${type} is emulated: the link is kept in a hidden block of the issue description and shown on GitLab as "relates to" (fills.linkTypes.${type}: relate-block, accepted with fidelity: degrade); editing the description on GitLab can overwrite it`
		);
		return this.read(issue.iid);
	}

	private async removeBlockLink(
		type: 'duplicateOf' | 'causedBy',
		id: string,
		targetId: string,
		options?: WriteOptions
	): Promise<VersionedRecord> {
		this.requireBlockFill(type, 'removeLink');
		const { issue } = await this.prepare(id, options, ['links']);
		const source = String(issue.iid);
		const targetRef = targetId.replace('#', '');
		const parts = splitBody(issue, this.map);
		if (!parts.blockLinks.some(link => link.type === type && link.target === targetRef)) {
			throw new TaskConflictError(`Task "${source}" is not ${type} "${targetId}"`);
		}
		const links = this.linksOfBlock(parts.blockData).filter(
			link => !(link?.type === type && String(link.target) === targetRef)
		);
		const data: Record<string, unknown> = { ...(parts.blockData ?? {}) };
		if (links.length === 0) delete data['links'];
		else data['links'] = links;
		const body = composeBody(parts.visibleText, data);
		this.checkText('removeLink', body, 'description');
		const repair = `task unlink ${source} ${type} ${targetRef}`;
		const steps: Step[] = [
			{
				description: `removed the ${type} entry from the description`,
				run: () => this.send('removeLink', source, 'PUT', this.path(issue.iid), { description: body }),
				applied: current => !this.blockTargets(current, type).includes(targetRef),
				repair,
			},
		];
		// The plain "relates to" link was added with the entry: it goes too, unless another entry (of this issue, or of the other
		// one pointing back) still needs it.
		let target: ApiIssue | undefined;
		try {
			target = (await this.host.loadIssue(targetRef, { revalidate: false })).issue;
		} catch (error) {
			if (!(error instanceof TaskNotFoundError)) throw error;
		}
		const needed =
			parts.blockLinks.some(
				link => !(link.type === type && link.target === targetRef) && link.target === targetRef
			) ||
			(target !== undefined &&
				(['duplicateOf', 'causedBy'] as const).some(kind => this.blockTargets(target, kind).includes(source)));
		const relation =
			target === undefined || needed
				? undefined
				: (await this.host.linked(issue)).find(
						item => item.iid === target.iid && item.link_type === 'relates_to'
					);
		if (relation !== undefined) {
			steps.push({
				description: `removed the link "relates to" #${targetRef}`,
				run: () =>
					this.sendTolerant(
						'removeLink',
						source,
						'DELETE',
						this.path(issue.iid, `/links/${relation.issue_link_id}`)
					),
				applied: async current =>
					!(await this.host.linked(current)).some(
						item => item.iid === relation.iid && item.link_type === 'relates_to'
					),
				repair,
			});
		}
		await this.runSteps('removeLink', issue.iid, steps);
		return this.read(issue.iid);
	}

	// ---------------------------------------------------------------- comments

	private async userNotes(issue: ApiIssue): Promise<ApiNote[]> {
		const all = await this.host.client.getAll<ApiNote>(this.path(issue.iid, '/notes'), {
			query: {
				per_page: this.host.settings.pageSize,
				activity_filter: 'only_comments',
				sort: 'asc',
				order_by: 'created_at',
			},
			revalidate: true,
		});
		return all.items.filter(note => !note.system);
	}

	private async findNote(issue: ApiIssue, commentId: string): Promise<ApiNote> {
		const notes = await this.userNotes(issue);
		const found = notes.find(note => String(note.id) === commentId);
		if (found === undefined) {
			throw new CommentNotFoundError(
				String(issue.iid),
				commentId,
				notes.map(note => String(note.id))
			);
		}
		return found;
	}

	async addComment(
		id: string,
		text: string,
		options?: AddCommentOptions
	): Promise<Omit<BackendCommentChange, 'eventsBy'>> {
		if (options?.author !== undefined) {
			throw new UnsupportedByBackendError(
				'gitlab',
				'addComment',
				'comments',
				'GitLab writes the comment as the user of the token, so an author cannot be chosen: leave out --author (or "author" in the request).'
			);
		}
		if (options?.attachments !== undefined && options.attachments.length > 0) {
			return this.addCommentWithAttachments(id, text, options.attachments, options);
		}
		const clean = normalizeCommentText(text);
		this.checkText('addComment', clean, 'comment');
		const { issue } = await this.prepare(id, options, []);
		const created = (
			await this.send<ApiNote>('addComment', String(issue.iid), 'POST', this.path(issue.iid, '/notes'), {
				body: clean,
			})
		).body;
		return { task: await this.read(issue.iid), comment: commentsOf([created])[0]! };
	}

	/**
	 * A comment with images: every rule is checked and the issue is read BEFORE the first request that changes anything; then the
	 * images are uploaded one after the other, and only then is the comment created, so a refused upload posts nothing. A comment that
	 * fails after the uploads is a PartialWriteError (an upload cannot be removed: the files stay in the project, unreferenced).
	 */
	private async addCommentWithAttachments(
		id: string,
		text: string,
		attachments: readonly CommentAttachment[],
		options: AddCommentOptions
	): Promise<Omit<BackendCommentChange, 'eventsBy'>> {
		checkAttachments(attachments);
		// The body is measured with addresses of the final length, so a too long comment is refused before anything is uploaded.
		const measured = composeCommentBody(
			text,
			attachments.map(item => ({ name: item.name, alt: altOf(item), url: placeholderUrl(item.name) }))
		);
		this.checkText('addComment', measured, 'comment');
		const { issue } = await this.prepare(id, options, []);
		const uploaded = await uploadAttachments(
			this.host.client,
			this.host.projectPath,
			this.host.settings.project.ref,
			attachments
		);
		const body = composeCommentBody(text, uploaded);
		let created: ApiNote;
		try {
			created = (
				await this.send<ApiNote>('addComment', String(issue.iid), 'POST', this.path(issue.iid, '/notes'), {
					body,
				})
			).body;
		} catch (error) {
			throw new PartialWriteError({
				backendKind: 'gitlab',
				operation: 'addComment',
				taskId: String(issue.iid),
				applied: uploaded.map(item => `uploaded ${item.name} (${item.url})`),
				notApplied: [
					isUnknownOutcome(error)
						? `the comment itself (it may have been created: check ${this.host.issueUrl(issue.iid)})`
						: 'the comment itself',
				],
				hint: `${orphanNote(uploaded)} Run the same command again once the cause is fixed: the images are uploaded again.`,
				cause: error,
			});
		}
		return { task: await this.read(issue.iid), comment: commentsOf([created])[0]!, attachments: uploaded };
	}

	async editComment(
		id: string,
		commentId: string,
		text: string,
		options?: WriteOptions
	): Promise<Omit<BackendCommentEdit, 'eventsBy'>> {
		const clean = normalizeCommentText(text);
		this.checkText('editComment', clean, 'comment');
		const { issue } = await this.prepare(id, options, []);
		const before = await this.findNote(issue, commentId);
		if (before.body === clean) {
			return {
				task: await this.read(issue.iid),
				comment: commentsOf([before])[0]!,
				oldText: before.body,
				changed: false,
			};
		}
		const edited = (
			await this.send<ApiNote>(
				'editComment',
				String(issue.iid),
				'PUT',
				this.path(issue.iid, `/notes/${before.id}`),
				{
					body: clean,
				}
			)
		).body;
		return {
			task: await this.read(issue.iid),
			comment: commentsOf([edited])[0]!,
			oldText: before.body,
			changed: true,
		};
	}

	async removeComment(
		id: string,
		commentId: string,
		options?: WriteOptions
	): Promise<Omit<BackendCommentChange, 'eventsBy'>> {
		const { issue } = await this.prepare(id, options, []);
		const before = await this.findNote(issue, commentId);
		await this.sendTolerant(
			'removeComment',
			String(issue.iid),
			'DELETE',
			this.path(issue.iid, `/notes/${before.id}`)
		);
		return { task: await this.read(issue.iid), comment: commentsOf([before])[0]! };
	}

	// ---------------------------------------------------------------- delete

	private deleteUnsupported(): UnsupportedByBackendError {
		return new UnsupportedByBackendError(
			'gitlab',
			'deleteTask',
			'delete',
			'Deleting an issue needs the Planner or Owner role (or being its author since GitLab 18.10) and is not done unless the project asks for it. Declare a fill in storage.options.fills of the project config: "delete: hard" (REST DELETE of the issue; exact) or "delete: tombstone" with fidelity: degrade (the issue is closed, labelled task:deleted and hidden from task; it stays on GitLab; approximate). Or close it instead: task set-status <id> <terminal status>.'
		);
	}

	async deleteTask(id: string, options?: WriteOptions): Promise<boolean> {
		const mode = this.fill('delete');
		if (mode !== 'tombstone' && mode !== 'hard') throw this.deleteUnsupported();
		let issue: ApiIssue;
		try {
			({ issue } = await this.prepare(id, options, FIELD_GROUPS));
		} catch (error) {
			if (error instanceof TaskNotFoundError) return false;
			throw error;
		}
		// Already deleted (a tombstone) is gone, as for a task that does not exist.
		if (mode === 'tombstone' && isTombstone(issue)) return false;
		return mode === 'hard' ? this.deleteHard(issue) : this.deleteTombstone(issue);
	}

	private async deleteHard(issue: ApiIssue): Promise<boolean> {
		const iid = issue.iid;
		try {
			await this.send('deleteTask', String(iid), 'DELETE', this.path(iid));
		} catch (error) {
			if (error instanceof TaskNotFoundError) return false;
			if (error instanceof BackendAuthError && error.reason === 'forbidden') {
				throw new BackendAuthError(
					'gitlab',
					'forbidden',
					`GitLab refused to delete issue #${iid}: ${error.message}`,
					'Deleting an issue needs the Planner or Owner role on the project (or being the author of the issue since GitLab 18.10). Use a token of such a user, or declare "delete: tombstone" with fidelity: degrade in storage.options.fills instead (the issue is closed and hidden, not deleted).'
				);
			}
			throw error;
		}
		try {
			await this.host.loadIssue(String(iid), { revalidate: true });
		} catch (error) {
			if (error instanceof TaskNotFoundError) return true;
			throw error;
		}
		throw new BackendDataError(
			'gitlab',
			`issue #${iid}`,
			`GitLab said issue #${iid} was deleted, but it is still there`,
			`Look at ${this.host.issueUrl(iid)}`
		);
	}

	private async deleteTombstone(issue: ApiIssue): Promise<boolean> {
		const iid = issue.iid;
		const closing = stateOf(issue) !== 'closed';
		// ONE PUT closes and hides the issue: until it lands the issue is a task like any other, and the command can be run again.
		this.checkLabelCount(iid, [...labelNames(issue), TOMBSTONE_LABEL]);
		// Like a real deletion, the children of a hidden task become roots: they would point at a task nobody can see. A native Task has none.
		const orphans = issue.issue_type === 'task' ? [] : (await this.host.workItems.read(issue)).childIids;
		const detach: Step[] = [];
		for (const childIid of orphans) {
			const child = (await this.host.loadIssue(String(childIid), { revalidate: false })).issue;
			detach.push({
				description: `detached #${childIid} from the task`,
				run: () => this.host.workItems.setParent(child, null, 'deleteTask'),
				applied: async () => (await this.host.workItems.read(child)).parentIid === undefined,
				repair: `task delete ${iid}`,
			});
		}
		await this.runSteps('deleteTask', iid, [
			...detach,
			{
				description: `${closing ? 'closed the issue and ' : ''}labelled it ${TOMBSTONE_LABEL}`,
				run: async () => {
					const answer = (
						await this.send<ApiIssue>('deleteTask', String(iid), 'PUT', this.path(iid), {
							...(closing ? { state_event: 'close' } : {}),
							add_labels: TOMBSTONE_LABEL,
						})
					).body;
					if (!isTombstone(answer) || stateOf(answer) !== 'closed') {
						throw this.notApplied('deleteTask', iid, 'the deletion', answer);
					}
				},
				applied: current => isTombstone(current) && stateOf(current) === 'closed',
				repair: `task delete ${iid}`,
			},
		]);
		this.emulated(
			`delete is emulated: issue #${iid} was closed and labelled ${TOMBSTONE_LABEL}; it is hidden from task but still on GitLab, and its number stays used (fills.delete: tombstone, accepted with fidelity: degrade)`
		);
		return true;
	}
}
