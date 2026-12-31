// The port of a distributed project: reads go to the wrapped storage, every write is ONE message handed to the delivering layer.
// A write answers only what this node then shows; anything else is an error, never a success. Events are published by the actor of
// each node (`eventsBy: applier`).
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import {
	CommentNotFoundError,
	assertHasParent,
	assertLinkAllowed,
	assertLinked,
	assertNoParentCycle,
	assertNotOwnParent,
	assertNotSelfLink,
	assertStatusChange,
	normalizeCommentAuthor,
	DistributedWriteRefusedError,
	parseActorCommand,
	TaskConflictError,
	TaskNotFoundError,
	TaskClaimedError,
	TaskNotClaimedError,
	TaskReleaseRefusedError,
	carriedHolderProbe,
	decideClaim,
	normalizeClaimRequest,
	checkAssigneeExpectation,
	assertNoLiveLease,
	InvalidTaskFieldError,
	normalizeAssignee,
	normalizeCommentText,
	normalizePriority,
	UnsupportedByBackendError,
	checkAttachments,
	encodeWireName,
	derivedCommentId,
	derivedTaskId,
	encodeActorMessage,
	WriteOutcomeUnknownError,
	WriteSubmittedError,
} from '@wadeck-app/task-core';
import type {
	CommentAttachment,
	TaskAttachment,
	ActorOperationName,
	AddCommentOptions,
	BackendCapabilities,
	BackendClaimInput,
	BackendClaimResult,
	ReleaseOptions,
	BackendCommentChange,
	BackendCommentEdit,
	BackendDeleteResult,
	BackendReleaseResult,
	CreateTaskInput,
	LabelCount,
	LabelSyncReport,
	LinkType,
	ListQuery,
	OperationInputs,
	Page,
	Published,
	SetAssigneeOptions,
	ShareableConfig,
	StampOptions,
	TaskBackend,
	TaskLink,
	TaskLinks,
	TaskRecord,
	TaskStatus,
	TaskSummary,
	TaskTreeNode,
	TextChange,
	VersionedRecord,
	WriteOptions,
	WrittenRecord,
} from '@wadeck-app/task-core';

import type { DistributionHost, ReadNotice, StorageContext, WriteReceipt } from '../kinds.js';
import type { DistributionClient } from './client.js';
import { UNKNOWN_FIX } from './product.js';
import { judge } from './verdict.js';

/**
 * What a distributed project can do: what the wrapped storage can, minus what no message carries. Statuses are the configured ones
 * (each applier checks them), and no caller can impose a stamp: the delivering layer gives it.
 */
export function distributedCapabilities(inner: BackendCapabilities): BackendCapabilities {
	return {
		...inner,
		concurrency: 'none',
		status: inner.status === 'free' ? 'mapped' : inner.status,
		imposedStamps: false,
	};
}

export interface DistributeBackendInit {
	inner: TaskBackend;
	/** Makes the capabilities of the wrapped storage final (remote). */
	ready?: () => Promise<void>;
	client: DistributionClient;
	/** The registry name of the project: the same on every node. */
	project: string;
	/** The data folder of this node: where the wrapped storage keeps the files. */
	dataDir: string;
	/** The configured status names. */
	statuses: readonly string[];
	host: DistributionHost;
	log: StorageContext['log'];
}

interface Sent {
	id: string;
	receipt: WriteReceipt;
	/** The daemon named this machine among those that applied: no need to find the effect. */
	ownApplied: boolean;
}

export class DistributeBackend implements TaskBackend {
	readonly kind = 'allowlist-distribute' as const;
	private readonly receipts: WriteReceipt[] = [];
	private readonly warned = new Set<string>();
	private readonly notices: ReadNotice[] = [];

	constructor(private readonly init: DistributeBackendInit) {}

	get capabilities(): BackendCapabilities {
		return distributedCapabilities(this.init.inner.capabilities);
	}

	takeReceipts(): WriteReceipt[] {
		return this.receipts.splice(0);
	}

	takeNotices(): ReadNotice[] {
		return this.notices.splice(0);
	}

	/** Logged, then told to the host or kept as a notice: once, however many writes get the same one. */
	private warn(id: string | undefined, warning: string): void {
		if (this.warned.has(warning)) return;
		this.warned.add(warning);
		this.init.log('warn', `distribute: id=${id ?? '?'} warning=${warning}`);
		if (this.init.host.onWarning === undefined) this.notices.push({ kind: 'distribution', text: warning });
		else this.init.host.onWarning(warning);
	}

	// ---- reads: the wrapped storage ----
	list(): Promise<TaskSummary[]> {
		return this.init.inner.list();
	}
	listPage(query?: ListQuery): Promise<Page<TaskSummary>> {
		return this.init.inner.listPage(query);
	}
	get(id: string): Promise<VersionedRecord> {
		return this.init.inner.get(id);
	}
	getMany(ids: readonly string[]): Promise<VersionedRecord[]> {
		return this.init.inner.getMany(ids);
	}
	findByPrefix(prefix: string): Promise<VersionedRecord> {
		return this.init.inner.findByPrefix(prefix);
	}
	resolve(prefix: string) {
		return this.init.inner.resolve(prefix);
	}
	listLabels(): Promise<LabelCount[]> {
		return this.init.inner.listLabels();
	}
	getLinks(id: string): Promise<TaskLinks> {
		return this.init.inner.getLinks(id);
	}
	getLinksLenient(id: string): Promise<{ links: TaskLinks; dangling: TaskLink[] }> {
		return this.init.inner.getLinksLenient(id);
	}
	getOpenBlockers(id: string, isTerminal: (status: TaskStatus) => boolean): Promise<TaskSummary[]> {
		return this.init.inner.getOpenBlockers(id, isTerminal);
	}
	getUnblockedBy(blockerId: string, isTerminal: (status: TaskStatus) => boolean): Promise<TaskSummary[]> {
		return this.init.inner.getUnblockedBy(blockerId, isTerminal);
	}
	getChildren(id: string): Promise<TaskSummary[]> {
		return this.init.inner.getChildren(id);
	}
	getTree(id: string): Promise<TaskTreeNode> {
		return this.init.inner.getTree(id);
	}
	getForest(options?: { parentId?: string; predicate?: (task: TaskSummary) => boolean }): Promise<TaskTreeNode[]> {
		return this.init.inner.getForest(options);
	}
	getDescendants(id: string): Promise<TaskSummary[]> {
		return this.init.inner.getDescendants(id);
	}
	getFullTree(id: string): Promise<TaskTreeNode> {
		return this.init.inner.getFullTree(id);
	}
	getAncestors(id: string): Promise<TaskSummary[]> {
		return this.init.inner.getAncestors(id);
	}
	async prepare(needs: { priority?: boolean }): Promise<void> {
		await this.init.inner.prepare?.(needs);
	}

	// ---- the one way a write leaves ----
	private refuse(operation: string, capability: keyof BackendCapabilities, why: string): never {
		throw new UnsupportedByBackendError(this.kind, operation, capability, `${why} Nothing was sent.`);
	}

	private checkOptions(operation: string, options: WriteOptions | undefined): void {
		if (options?.expectedRevision !== undefined) {
			this.refuse(
				operation,
				'concurrency',
				'A distributed write carries no expected revision: read the task again and redo it.'
			);
		}
		if (options?.stamp !== undefined) {
			this.refuse(
				operation,
				'imposedStamps',
				'The id, time and author of a distributed write are given by the layer that delivers it.'
			);
		}
	}

	private async send<N extends ActorOperationName>(operation: N, input: OperationInputs[N]): Promise<Sent> {
		const { inner, ready, client, project, host, log } = this.init;
		await ready?.();
		if (inner.capabilities.imposedStamps !== true) {
			this.refuse(
				operation,
				'imposedStamps',
				`The wrapped ${inner.kind} storage cannot replay a write: wrap one that declares imposedStamps (local).`
			);
		}
		const message = encodeActorMessage(operation, input, project, host.configHash());
		const { schema } = parseActorCommand(message.command)!;
		const facts = `operation=${operation} schema=${schema} project=${project}`;
		const started = Date.now();
		let id: string | undefined;
		log('info', `distribute: ${facts} stage=submit wait=${host.wait}`);
		try {
			const submission = await client.submit(message, {
				wait: host.wait,
				onWarning: warning => this.warn(id, warning),
				onSubmitted: submitted => {
					id = submitted;
					log('info', `distribute: id=${submitted} ${facts} stage=submitted`);
					host.onSubmitted?.(submitted);
				},
			});
			id = submission.id;
			if (submission.kind === 'submitted') {
				throw new WriteSubmittedError(
					submission.id,
					`Nothing waited for it. Read the outcome with task show / task list --fresh before doing it again. ${UNKNOWN_FIX(submission.id)}`
				);
			}
			const receipt = judge(submission);
			log(
				'info',
				`distribute: id=${id} ${facts} stage=outcome outcome=applied ms=${Date.now() - started} applied=${receipt.appliedOn.join(',')} deferred=${receipt.deferredOn.join(',')} ignored=${receipt.ignoredOn.join(',')}`
			);
			// judge() accepted the answer: a machine named as this one has applied.
			const ownApplied = submission.machines.some(machine => machine.self === true);
			return { id: submission.id, receipt, ownApplied };
		} catch (error) {
			const name = error instanceof Error ? error.name : 'Error';
			const reason = error instanceof Error ? error.message.slice(0, 500) : String(error);
			log(
				'warn',
				`distribute: id=${id ?? '?'} ${facts} stage=outcome outcome=${name} ms=${Date.now() - started} reason=${reason}`
			);
			throw error;
		}
	}

	/** The write is a success only when this node applied it (said so, or shows the effect); the receipt is kept then. */
	private confirm(sent: Sent, shown: boolean): Published {
		if (!shown) {
			const ignored = sent.receipt.ignoredOn;
			const hint =
				ignored.length === 0
					? UNKNOWN_FIX(sent.id)
					: `If this machine is among ${ignored.join(', ')}: register the project here under the same name (project add <dir>). ${UNKNOWN_FIX(sent.id)}`;
			this.init.log('error', `distribute: id=${sent.id} stage=verify outcome=not-shown`);
			throw new WriteOutcomeUnknownError(sent.id, 'this machine does not show the change', hint);
		}
		this.receipts.push(sent.receipt);
		return { eventsBy: 'applier' };
	}

	/** Refused before sending, as every applier would refuse it. */
	private checkStatus(operation: string, status: TaskStatus): void {
		if (this.init.statuses.includes(status)) return;
		this.refuse(
			operation,
			'status',
			`"${status}" is not a configured status (${this.init.statuses.join(', ')}): add it to the config and run task config sync.`
		);
	}

	/** The record on this node, undefined when there is none. */
	private async found(id: string): Promise<VersionedRecord | undefined> {
		try {
			return await this.init.inner.get(id);
		} catch (error) {
			if (error instanceof TaskNotFoundError) return undefined;
			throw error;
		}
	}

	private async change<N extends ActorOperationName>(
		operation: N,
		input: OperationInputs[N] & { id: string },
		options: WriteOptions | undefined,
		shows: (record: VersionedRecord, sent: Sent) => boolean,
		/** The answer is made of something that must still be there (a comment). */
		needsEffect = false,
		/** Throws what the local storage would throw from this node's state: nothing is sent then. */
		refusal?: (record: VersionedRecord) => void | Promise<void>
	): Promise<WrittenRecord> {
		this.checkOptions(operation, options);
		// A write on a task this node does not have could never be confirmed here.
		const current = await this.init.inner.get(input.id);
		await refusal?.(current);
		let sent: Sent;
		try {
			sent = await this.send(operation, input);
		} catch (error) {
			if (!(error instanceof DistributedWriteRefusedError)) throw error;
			// Refused everywhere: a relation that cannot be made, or an effect this node already shows, is a conflict.
			const now = await this.found(input.id);
			const conflict =
				operation === 'setParent' ||
				operation === 'addLink' ||
				(now !== undefined && !needsEffect && shows(now, { id: error.operationId } as Sent));
			throw conflict ? new TaskConflictError(error.message) : error;
		}
		const record = await this.found(input.id);
		const shown = record !== undefined && (shows(record, sent) || (sent.ownApplied && !needsEffect));
		const published = this.confirm(sent, shown);
		return { ...record!, ...published };
	}

	// ---- files ----
	/** Refused before anything is sent: a storage that keeps no file, a file breaking the rules, a name too long for a message. */
	private async checkFiles(
		operation: string,
		capability: 'taskAttachments' | 'commentAttachments',
		files: readonly CommentAttachment[]
	): Promise<void> {
		if (files.length === 0) return;
		await this.init.ready?.();
		if (this.capabilities[capability] !== true) {
			this.refuse(operation, capability, `The wrapped ${this.init.inner.kind} storage keeps no such file.`);
		}
		checkAttachments(files);
		for (const file of files) encodeWireName(file.name, file.alt);
	}

	/** Whether `entries` hold every one of `files`, each with its bytes readable on this node. */
	private holds(
		entries: readonly TaskAttachment[],
		files: readonly CommentAttachment[],
		by: 'entry' | 'content' = 'entry'
	): boolean {
		const digest = (bytes: Uint8Array): string => crypto.createHash('sha256').update(bytes).digest('hex');
		return files.every(file =>
			entries.some(entry => {
				if (by === 'entry' && (entry.name !== file.name || entry.alt !== (file.alt ?? file.name))) return false;
				try {
					const stored = fs.readFileSync(path.join(this.init.dataDir, ...entry.file.split('/')));
					return digest(stored) === digest(file.bytes);
				} catch {
					// No file on this node: the write is not shown.
					return false;
				}
			})
		);
	}

	// ---- writes ----
	async create(input: CreateTaskInput, options?: StampOptions): Promise<WrittenRecord> {
		this.checkOptions('create', options);
		const files = input.attachments ?? [];
		await this.checkFiles('create with attachments', 'taskAttachments', files);
		this.checkStatus('create', input.status);
		if (input.idempotencyKey !== undefined) this.init.host.checkKeyedCreate(input.idempotencyKey, input);
		if (input.priority !== undefined) normalizePriority(input.priority);
		if (input.parentId !== undefined) await this.init.inner.get(input.parentId);
		const { createdAt: _createdAt, ...fields } = input;
		const sent = await this.send('create', fields);
		let record = await this.found(derivedTaskId(sent.id));
		let duplicate = false;
		if (record === undefined && input.idempotencyKey !== undefined) {
			const earlier = this.init.host.findKeyedTask(input.idempotencyKey);
			record = earlier === undefined ? undefined : await this.found(earlier);
			duplicate = record !== undefined;
		}
		// A duplicate may hold a file attached by hand since, under another alt: the content is what counts.
		const shown =
			record !== undefined && this.holds(record.attachments ?? [], files, duplicate ? 'content' : 'entry');
		const published = this.confirm(sent, shown);
		return { ...record!, ...published, ...(duplicate ? { duplicate } : {}) };
	}

	updateStatus(id: string, status: TaskStatus, options?: WriteOptions): Promise<WrittenRecord> {
		return Promise.resolve().then(() => {
			this.checkStatus('updateStatus', status);
			return this.change(
				'updateStatus',
				{ id, status },
				options,
				record => record.status === status,
				false,
				current => assertStatusChange(id, current.status, status)
			);
		});
	}

	setText(id: string, text: TextChange, options?: WriteOptions): Promise<WrittenRecord> {
		return this.change('setText', { id, ...text }, options, record => {
			const title = text.title === undefined || record.title === text.title.trim();
			const wanted = text.description?.trim();
			const body = (record.description ?? '').trim();
			// An empty description, or one equal to the title, is stored as none.
			return title && (wanted === undefined || body === wanted || (body === '' && wanted === record.title));
		});
	}

	setTitle(id: string, title: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.setText(id, { title }, options);
	}

	setDescription(id: string, description: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.setText(id, { description }, options);
	}

	setType(id: string, type: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.change('setType', { id, type }, options, record => record.type === type);
	}

	clearType(id: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.change('clearType', { id }, options, record => record.type === undefined);
	}

	addLabel(id: string, label: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.change('addLabel', { id, label }, options, record => (record.labels ?? []).includes(label.trim()));
	}

	removeLabel(id: string, label: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.change(
			'removeLabel',
			{ id, label },
			options,
			record => !(record.labels ?? []).includes(label.trim())
		);
	}

	setMeta(id: string, key: string, value: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.change('setMeta', { id, key, value }, options, record => record.meta?.[key] === value);
	}

	removeMeta(id: string, key: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.change('removeMeta', { id, key }, options, record => !Object.hasOwn(record.meta ?? {}, key));
	}

	async setParent(id: string, parentId: string, options?: WriteOptions): Promise<WrittenRecord> {
		await this.init.inner.get(parentId);
		return this.change(
			'setParent',
			{ id, parentId },
			options,
			record => record.parentId === parentId,
			false,
			async () => {
				assertNotOwnParent(id, parentId);
				assertNoParentCycle(id, parentId, await this.init.inner.list());
			}
		);
	}

	removeParent(id: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.change(
			'removeParent',
			{ id },
			options,
			record => record.parentId === undefined,
			false,
			current => assertHasParent(id, current.parentId)
		);
	}

	async addLink(id: string, type: LinkType, targetId: string, options?: WriteOptions): Promise<WrittenRecord> {
		await this.init.inner.get(targetId);
		return this.change(
			'addLink',
			{ id, type, targetId },
			options,
			record => linked(record, type, targetId),
			false,
			async current => {
				assertNotSelfLink(id, targetId);
				assertLinkAllowed(id, current.links ?? [], type, targetId, await this.init.inner.list());
			}
		);
	}

	removeLink(id: string, type: LinkType, targetId: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.change(
			'removeLink',
			{ id, type, targetId },
			options,
			record => !linked(record, type, targetId),
			false,
			current => assertLinked(id, current.links ?? [], type, targetId)
		);
	}

	async addComment(id: string, text: string, options?: AddCommentOptions): Promise<BackendCommentChange> {
		const attachments = [...(options?.attachments ?? [])];
		await this.checkFiles('attaching files to a comment', 'commentAttachments', attachments);
		normalizeCommentText(text);
		const author = options?.author;
		normalizeCommentAuthor(author);
		let commentId = '';
		const task = await this.change(
			'addComment',
			{
				id,
				text,
				...(author === undefined ? {} : { author }),
				...(attachments.length === 0 ? {} : { attachments }),
			},
			options,
			(record, sent) => {
				commentId = derivedCommentId(sent.id);
				const own = (record.attachments ?? []).filter(a => a.commentId === commentId);
				return (record.comments ?? []).some(c => c.id === commentId) && this.holds(own, attachments);
			},
			true
		);
		const stored = (task.attachments ?? []).filter(a => a.commentId === commentId);
		return {
			task,
			comment: task.comments!.find(c => c.id === commentId)!,
			eventsBy: task.eventsBy,
			...(attachments.length === 0
				? {}
				: {
						// As the local storage answers: `url` is the path of the file on this node.
						attachments: stored.map(a => ({
							name: a.name,
							alt: a.alt,
							url: path.join(this.init.dataDir, ...a.file.split('/')),
						})),
					}),
		};
	}

	/** A comment this node does not have could never be confirmed here. */
	private async comment(id: string, commentId: string) {
		const comments = (await this.init.inner.get(id)).comments ?? [];
		const found = comments.find(c => c.id === commentId);
		if (found === undefined) {
			throw new CommentNotFoundError(
				id,
				commentId,
				comments.map(c => c.id)
			);
		}
		return found;
	}

	async editComment(
		id: string,
		commentId: string,
		text: string,
		options?: WriteOptions
	): Promise<BackendCommentEdit> {
		normalizeCommentText(text);
		const before = await this.comment(id, commentId);
		const task = await this.change(
			'editComment',
			{ id, commentId, text },
			options,
			record => (record.comments ?? []).some(c => c.id === commentId && c.text === text.trim()),
			true
		);
		const comment = task.comments!.find(c => c.id === commentId)!;
		const oldText = before.text;
		return { task, comment, oldText, changed: oldText !== comment.text, eventsBy: task.eventsBy };
	}

	async removeComment(id: string, commentId: string, options?: WriteOptions): Promise<BackendCommentChange> {
		const before = await this.comment(id, commentId);
		const task = await this.change(
			'removeComment',
			{ id, commentId },
			options,
			record => !(record.comments ?? []).some(c => c.id === commentId)
		);
		return { task, comment: before, eventsBy: task.eventsBy };
	}

	async setPriority(id: string, priority: string, options?: WriteOptions): Promise<WrittenRecord> {
		normalizePriority(priority);
		return this.change('setPriority', { id, priority }, options, record => record.priority === priority);
	}

	clearPriority(id: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.change('clearPriority', { id }, options, record => record.priority === undefined);
	}

	async setAssignee(id: string, assignee: string, options?: SetAssigneeOptions): Promise<WrittenRecord> {
		normalizeAssignee(assignee);
		const current = await this.init.inner.get(id);
		const stored = current.assignee;
		checkAssigneeExpectation(id, stored, assignee, options?.expected);
		// Judged by the sender: `expected` in the message names the holder it decided to replace (the message has no force field).
		if (options?.force !== true && options?.expected === undefined) {
			assertNoLiveLease(id, current, new Date().toISOString(), assignee.trim());
		}
		// The message carries who held the task when it was proposed: of two concurrent assignments, one wins everywhere.
		const expected = options?.expected !== undefined ? options.expected : (stored ?? null);
		return this.change(
			'setAssignee',
			{ id, assignee, expected },
			options,
			record => record.assignee === assignee.trim() && record.claimUntil === undefined
		);
	}

	async clearAssignee(id: string, options?: WriteOptions): Promise<WrittenRecord> {
		assertNoLiveLease(id, await this.init.inner.get(id), new Date().toISOString());
		return this.change('clearAssignee', { id }, options, record => record.assignee === undefined);
	}

	async deleteTask(id: string, options?: WriteOptions): Promise<boolean> {
		this.checkOptions('deleteTasks', options);
		return (await this.deleteTasks([id])).deleted.length > 0;
	}

	async deleteTasks(ids: readonly string[], options?: StampOptions): Promise<BackendDeleteResult> {
		this.checkOptions('deleteTasks', options);
		const present = async (): Promise<Set<string>> => new Set((await this.init.inner.list()).map(t => t.id));
		const before = await present();
		// A task this node does not have is not deleted, as on every storage; nothing to delete sends nothing.
		const wanted = ids.filter(id => before.has(id));
		if (wanted.length === 0) return { deleted: [], eventsBy: 'applier' };
		const sent = await this.send('deleteTasks', { ids: wanted });
		const after = await present();
		const published = this.confirm(sent, sent.ownApplied || wanted.every(id => !after.has(id)));
		return { deleted: wanted, ...published };
	}

	async syncConfig(config: ShareableConfig): Promise<Published> {
		const sent = await this.send('syncConfig', { config });
		// This node is the sender: it holds the config already, there is nothing further to read back.
		return this.confirm(sent, true);
	}

	// ---- claim and release: the first message in the log wins, on every node ----
	async claim(id: string, input: BackendClaimInput): Promise<BackendClaimResult> {
		const { expectedRevision, stamp, ...raw } = input;
		this.checkOptions('claim', {
			...(expectedRevision === undefined ? {} : { expectedRevision }),
			...(stamp === undefined ? {} : { stamp }),
		});
		const { expected, ...asked } = raw as typeof raw & { expected?: string | null };
		// The signed field list of a claim has no `expected`: checked here alone it would not hold against an earlier message.
		if (expected !== undefined) {
			throw new InvalidTaskFieldError(
				'assignee',
				'--expected cannot be combined with a lease on a distributed project: the signed claim message cannot carry it, so it would not be atomic',
				'Drop --expected, or read the holder (task show <id>) and take it over with --force.'
			);
		}
		const request = normalizeClaimRequest(asked);
		const before = await this.init.inner.get(id);
		// What this node already knows refuses without sending. A gone holder is judged here, by the sender, never by an applier.
		const decision = decideClaim(id, before, request);
		const { pid, procStart } = before.holder ?? {};
		const goneHolder =
			decision.takeoverReason === undefined || pid === undefined
				? undefined
				: { pid, ...(procStart === undefined ? {} : { procStart }) };
		let sent: Sent;
		try {
			sent = await this.send('claim', { id, ...request, ...(goneHolder === undefined ? {} : { goneHolder }) });
		} catch (error) {
			if (!(error instanceof DistributedWriteRefusedError)) throw error;
			// A claim ordered before this one: judged on what this node now holds, it throws TaskClaimedError.
			const now = await this.found(id);
			if (now !== undefined) decideClaim(id, now, request, { probeHolder: carriedHolderProbe(goneHolder) });
			throw error;
		}
		const record = await this.found(id);
		const mine = record?.assignee === request.claimedBy && record.claimUntil === request.leaseUntil;
		const other =
			record?.assignee !== request.claimedBy && record?.claimUntil !== undefined ? record.assignee : undefined;
		const end = record?.claimUntil === undefined ? undefined : Date.parse(record.claimUntil);
		const remaining = end === undefined ? 0 : end - Date.parse(request.now);
		if (other !== undefined && remaining > 0)
			throw new TaskClaimedError(id, other, record!.claimUntil!, remaining, false);
		// How the claim went was decided by the applier: its activity entry says it.
		const entry = [...(record?.activity ?? [])]
			.reverse()
			.find(
				e =>
					e.kind === 'claim' &&
					!e.inverse &&
					e.field === request.leaseUntil &&
					e.newValue === request.claimedBy
			);
		const published = this.confirm(sent, mine && entry !== undefined);
		const previous = entry!.oldValue;
		const outcome = previous === undefined ? 'claimed' : previous === request.claimedBy ? 'renewed' : 'takeover';
		const tookGone =
			goneHolder !== undefined && outcome !== 'renewed' && (previous ?? request.claimedBy) === before.assignee;
		return {
			task: record!,
			outcome,
			...(outcome === 'takeover' ? { previousAssignee: previous! } : {}),
			...(tookGone ? { takeoverReason: decision.takeoverReason! } : {}),
			...published,
		};
	}

	/** The refusals of a release, as every storage words them. */
	private checkRelease(
		id: string,
		holder: string | undefined,
		requestedBy: string | undefined,
		force: boolean
	): string {
		if (holder === undefined) throw new TaskNotClaimedError(id);
		if (requestedBy !== undefined && !force && requestedBy !== holder) {
			throw new TaskReleaseRefusedError(id, holder, requestedBy);
		}
		return holder;
	}

	async release(id: string, options: ReleaseOptions = {}): Promise<BackendReleaseResult> {
		this.checkOptions('release', options);
		const force = options.force === true;
		const requestedBy = options.claimedBy === undefined ? undefined : normalizeAssignee(options.claimedBy);
		const current = await this.init.inner.get(id);
		const holder = this.checkRelease(id, current.assignee, requestedBy, force);
		if (!force && requestedBy === undefined) assertNoLiveLease(id, current, new Date().toISOString());
		// Without --force the message names who held the task when proposed: a claim that got in between is not released.
		const claimedBy = force ? requestedBy : holder;
		let sent: Sent;
		try {
			sent = await this.send('release', {
				id,
				...(claimedBy === undefined ? {} : { claimedBy }),
				...(force ? { force } : {}),
			});
		} catch (error) {
			if (!(error instanceof DistributedWriteRefusedError)) throw error;
			const now = await this.found(id);
			if (now !== undefined) this.checkRelease(id, now.assignee, claimedBy, force);
			throw error;
		}
		const record = await this.found(id);
		const published = this.confirm(
			sent,
			record !== undefined && (record.assignee === undefined || sent.ownApplied)
		);
		const released = [...(record!.activity ?? [])].reverse().find(e => e.kind === 'release' && !e.inverse);
		return { task: record!, previousAssignee: released?.oldValue ?? holder, ...published };
	}

	async addAttachments(
		id: string,
		attachments: readonly CommentAttachment[],
		options?: WriteOptions
	): Promise<WrittenRecord> {
		await this.checkFiles('attaching files to a task', 'taskAttachments', attachments);
		const before = new Set(((await this.init.inner.get(id)).attachments ?? []).map(a => a.file));
		return this.change(
			'addAttachments',
			{ id, attachments: [...attachments] },
			options,
			record =>
				this.holds(
					(record.attachments ?? []).filter(a => !before.has(a.file)),
					attachments
				),
			true
		);
	}

	syncLabels(): Promise<LabelSyncReport> {
		return Promise.resolve().then(() =>
			this.refuse(
				'syncLabels',
				'writes',
				'Creating labels is not distributed: run it where the storage is used directly.'
			)
		);
	}
}

function linked(record: TaskRecord, type: LinkType, targetId: string): boolean {
	return (record.links ?? []).some(link => link.type === type && link.target === targetId);
}
