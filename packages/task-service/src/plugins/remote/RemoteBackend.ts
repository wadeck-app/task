// The port as calls on a peer: each method is ONE catalogue operation handed to the transport. Nothing is stored or emulated here.
import {
	LOCAL_CAPABILITIES,
	OPERATION_CATALOGUE,
	UnsupportedByBackendError,
	InvalidTaskFieldError,
	assertCreateSupported,
	pruneForest,
} from '@wadeck-app/task-core';
import type {
	AddCommentOptions,
	BackendCapabilities,
	BackendClaimInput,
	BackendClaimResult,
	BackendCommentChange,
	BackendCommentEdit,
	BackendDeleteResult,
	BackendReleaseResult,
	CommentAttachment,
	CreateTaskInput,
	LabelCount,
	LabelSyncReport,
	LinkType,
	ListQuery,
	OperationInputs,
	OperationName,
	OperationResult,
	Page,
	ProjectSettings,
	ReleaseOptions,
	SetAssigneeOptions,
	StampOptions,
	TaskBackend,
	TaskLink,
	TaskLinks,
	TaskStatus,
	TaskSummary,
	TaskTreeNode,
	TextChange,
	VersionedRecord,
	WriteOptions,
	WrittenRecord,
} from '@wadeck-app/task-core';

import type { ReadNotice } from '../kinds.js';
import { configDifferences } from './configDiff.js';
import { PeerUnreachableError, RemoteFailedError } from './transport.js';
import type { Delivery, RemoteEnvelope, TransportInstance } from './transport.js';

/** Files do not fit a bounded operation. */
const withoutFiles = (capabilities: BackendCapabilities): BackendCapabilities => ({
	...capabilities,
	commentAttachments: false,
	taskAttachments: false,
});

/** The most a peer can offer: what is declared until the peer has answered. */
export const REMOTE_CAPABILITIES: BackendCapabilities = Object.freeze(withoutFiles(LOCAL_CAPABILITIES));

export interface RemoteBackendInit {
	transport: TransportInstance;
	peer: string;
	/** The projects the operations went through, this one last. */
	route: readonly string[];
	/** Statuses, types and priorities of this project, compared with the peer's at the first write. */
	settings: ProjectSettings;
	delivery: Delivery;
	/** The task log: writes and failures always, successful reads only with `debug`. */
	log: (level: 'info' | 'warn' | 'error', message: string) => void;
	debug?: boolean;
	freshReads?: boolean;
	memoryCache?: boolean;
}

/** The fields of the input that were given: an absent one is left out, as the closed inputs of the catalogue want. */
function given<T extends object>(input: T): T {
	return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as T;
}

export class RemoteBackend implements TaskBackend {
	readonly kind = 'remote' as const;
	private peerCapabilities: BackendCapabilities | undefined;
	private readiness: Promise<void> | undefined;
	private readonly notices = new Map<string, ReadNotice>();

	constructor(private readonly init: RemoteBackendInit) {}

	get capabilities(): BackendCapabilities {
		return this.peerCapabilities ?? REMOTE_CAPABILITIES;
	}

	/** Asks the peer what it can do, once (again after a failure). Every operation waits for it. */
	ready(): Promise<void> {
		this.readiness ??= this.send('capabilities', {}).then(
			capabilities => {
				this.peerCapabilities = withoutFiles(capabilities);
			},
			(error: unknown) => {
				this.readiness = undefined;
				throw error;
			}
		);
		return this.readiness;
	}

	takeNotices(): ReadNotice[] {
		const taken = [...this.notices.values()];
		this.notices.clear();
		return taken;
	}

	private notice(notice: ReadNotice): void {
		this.notices.set(notice.text, notice);
	}

	private comparison: Promise<string | undefined> | undefined;

	/**
	 * What to say when this project and its peer are configured differently (or cannot be compared); undefined when they agree.
	 * Asked once, logged once. Never refuses anything.
	 */
	configWarning(): Promise<string | undefined> {
		const { peer, route, settings, log } = this.init;
		this.comparison ??= this.send('projectSettings', {}).then(
			theirs => {
				const differences = configDifferences(settings, theirs);
				if (differences === undefined) return undefined;
				const text = `"${route.at(-1)}" and its peer "${peer}" do not have the same config: ${differences}. Writes are stored as given: make statuses, types and priorities in the config.yml of both projects identical`;
				log('warn', `remote: ${text}`);
				return text;
			},
			(error: unknown) => {
				this.comparison = undefined;
				const text = `the config of the peer "${peer}" could not be compared with this project's: ${error instanceof Error ? error.message : String(error)}`;
				log('warn', `remote: ${text}`);
				return text;
			}
		);
		return this.comparison;
	}

	/** One transport call and the meaning of its answer. */
	private async send<N extends OperationName>(
		operation: N,
		input: OperationInputs[N],
		stamp?: StampOptions['stamp']
	): Promise<OperationResult<N>> {
		const { transport, peer, route, delivery, log, debug, freshReads, memoryCache } = this.init;
		const { schema, effect } = OPERATION_CATALOGUE[operation];
		const envelope: RemoteEnvelope = {
			schema,
			delivery,
			route: [...route],
			input: given(input as object) as Record<string, unknown>,
			...(stamp === undefined ? {} : { stamp }),
			...(freshReads === true ? { freshReads } : {}),
			...(memoryCache === true ? { memoryCache } : {}),
		};
		const started = Date.now();
		const say = (level: 'info' | 'warn' | 'error', outcome: string): void => {
			// A successful read is noise; a write or anything that went wrong is not.
			if (level === 'info' && effect === 'read' && debug !== true) return;
			log(level, `remote: ${operation} -> ${peer} hop ${route.length}: ${outcome} (${Date.now() - started} ms)`);
		};
		let answer;
		try {
			answer = await transport.call(peer, operation, envelope);
		} catch (error) {
			say('error', error instanceof Error ? error.name : String(error));
			throw error;
		}
		for (const notice of answer.notices ?? []) this.notice(notice);
		switch (answer.outcome) {
			case 'applied':
				say('info', 'applied');
				return answer.result as OperationResult<N>;
			case 'refused':
				say('warn', `refused, ${answer.error instanceof Error ? answer.error.name : 'error'}`);
				throw answer.error;
			case 'failed':
				say('error', `failed: ${answer.message}`);
				throw new RemoteFailedError(peer, operation, answer.message);
			case 'unreachable':
				say('warn', `unreachable: ${answer.reason}`);
				throw new PeerUnreachableError(peer, operation, answer.reason);
		}
	}

	private async call<N extends OperationName>(
		operation: N,
		input: OperationInputs[N],
		stamp?: StampOptions['stamp']
	): Promise<OperationResult<N>> {
		await this.ready();
		if (OPERATION_CATALOGUE[operation].effect === 'write') {
			const warning = await this.configWarning();
			if (warning !== undefined) this.notice({ kind: 'config', text: warning });
		}
		return this.send(operation, input, stamp);
	}

	/** A record as this storage answers it: the files the peer keeps with it are left out, and said so. */
	private record<T extends VersionedRecord>(record: T): T {
		if (record.attachments === undefined) return record;
		const { attachments, ...rest } = record;
		const { peer } = this.init;
		this.notice({
			kind: 'ignored',
			text: `task ${record.id} has ${attachments.length} file(s) kept on the peer "${peer}": the remote storage does not carry them (see them with: task show ${record.id} -p ${peer})`,
		});
		return { ...rest, withheldFiles: attachments.length } as unknown as T;
	}

	private withTask<T extends { task: VersionedRecord }>(change: T): T {
		return { ...change, task: this.record(change.task) };
	}

	/** A write on one task: the input takes the expected revision, the envelope the stamp. */
	private async write<N extends OperationName>(
		operation: N,
		input: OperationInputs[N],
		options: WriteOptions | undefined
	): Promise<OperationResult<N>> {
		const { expectedRevision, stamp } = options ?? {};
		return this.call(operation, { ...input, ...given({ expectedRevision }) }, stamp);
	}

	private async written<N extends OperationName>(
		operation: N,
		input: OperationInputs[N],
		options: WriteOptions | undefined
	): Promise<WrittenRecord> {
		return this.record((await this.write(operation, input, options)) as WrittenRecord);
	}

	private refuseFiles(operation: string, capability: 'commentAttachments' | 'taskAttachments'): never {
		throw new UnsupportedByBackendError(
			this.kind,
			operation,
			capability,
			`Files do not travel through the remote storage: run it on the peer project (-p ${this.init.peer}). Nothing was written.`
		);
	}

	// ---- reads ----
	list(): Promise<TaskSummary[]> {
		return this.call('list', {});
	}

	listPage(query: ListQuery = {}): Promise<Page<TaskSummary>> {
		return this.call('listPage', query);
	}

	async get(id: string): Promise<VersionedRecord> {
		return this.record(await this.call('get', { id }));
	}

	async getMany(ids: readonly string[]): Promise<VersionedRecord[]> {
		return (await this.call('getMany', { ids: [...ids] })).map(record => this.record(record));
	}

	async findByPrefix(prefix: string): Promise<VersionedRecord> {
		return this.record(await this.call('findByPrefix', { prefix }));
	}

	async resolve(prefix: string): Promise<VersionedRecord> {
		return this.record((await this.call('resolve', { prefix })) as VersionedRecord);
	}

	listLabels(): Promise<LabelCount[]> {
		return this.call('listLabels', {});
	}

	getLinks(id: string): Promise<TaskLinks> {
		return this.call('getLinks', { id });
	}

	getLinksLenient(id: string): Promise<{ links: TaskLinks; dangling: TaskLink[] }> {
		return this.call('getLinksLenient', { id });
	}

	// A predicate does not travel: every blocker is asked for and judged here.
	async getOpenBlockers(id: string, isTerminal: (status: TaskStatus) => boolean): Promise<TaskSummary[]> {
		const blockers = await this.call('getOpenBlockers', { id, terminalStatuses: [] });
		return blockers.filter(task => !isTerminal(task.status));
	}

	// The answer depends on the predicate over several tasks: it travels as the statuses the peer uses that satisfy it.
	async getUnblockedBy(blockerId: string, isTerminal: (status: TaskStatus) => boolean): Promise<TaskSummary[]> {
		const statuses = new Set((await this.call('list', {})).map(task => task.status));
		return this.call('getUnblockedBy', { blockerId, terminalStatuses: [...statuses].filter(isTerminal) });
	}

	getChildren(id: string): Promise<TaskSummary[]> {
		return this.call('getChildren', { id });
	}

	getTree(id: string): Promise<TaskTreeNode> {
		return this.call('getTree', { id });
	}

	async getForest({
		parentId,
		predicate,
	}: { parentId?: string; predicate?: (task: TaskSummary) => boolean } = {}): Promise<TaskTreeNode[]> {
		const forest = await this.call('getForest', given({ parentId }));
		return predicate === undefined ? forest : pruneForest(forest, predicate);
	}

	getDescendants(id: string): Promise<TaskSummary[]> {
		return this.call('getDescendants', { id });
	}

	getFullTree(id: string): Promise<TaskTreeNode> {
		return this.call('getFullTree', { id });
	}

	getAncestors(id: string): Promise<TaskSummary[]> {
		return this.call('getAncestors', { id });
	}

	async prepare(needs: { priority?: boolean }): Promise<void> {
		await this.call('prepare', needs);
	}

	// ---- writes ----
	async create(input: CreateTaskInput, options?: StampOptions): Promise<WrittenRecord> {
		if ((input.attachments?.length ?? 0) > 0) assertCreateSupported(this.kind, this.capabilities, input);
		// `createdAt` is honoured only by a backend whose traits keep it: this one promises nothing.
		const { createdAt: _createdAt, attachments: _attachments, ...fields } = input;
		return this.record((await this.call('create', fields, options?.stamp)) as WrittenRecord);
	}

	setText(id: string, change: TextChange, options?: WriteOptions): Promise<WrittenRecord> {
		return this.written('setText', { id, ...given(change) }, options);
	}

	updateStatus(id: string, status: TaskStatus, options?: WriteOptions): Promise<WrittenRecord> {
		return this.written('updateStatus', { id, status }, options);
	}

	setTitle(id: string, title: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.setText(id, { title }, options);
	}

	setDescription(id: string, description: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.setText(id, { description }, options);
	}

	setType(id: string, type: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.written('setType', { id, type }, options);
	}

	clearType(id: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.written('clearType', { id }, options);
	}

	addLabel(id: string, label: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.written('addLabel', { id, label }, options);
	}

	removeLabel(id: string, label: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.written('removeLabel', { id, label }, options);
	}

	setMeta(id: string, key: string, value: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.written('setMeta', { id, key, value }, options);
	}

	removeMeta(id: string, key: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.written('removeMeta', { id, key }, options);
	}

	setParent(id: string, parentId: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.written('setParent', { id, parentId }, options);
	}

	removeParent(id: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.written('removeParent', { id }, options);
	}

	addLink(id: string, type: LinkType, targetId: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.written('addLink', { id, type, targetId }, options);
	}

	removeLink(id: string, type: LinkType, targetId: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.written('removeLink', { id, type, targetId }, options);
	}

	async addComment(id: string, text: string, options?: AddCommentOptions): Promise<BackendCommentChange> {
		if ((options?.attachments?.length ?? 0) > 0) {
			this.refuseFiles('attaching files to a comment', 'commentAttachments');
		}
		const author = options?.author;
		return this.withTask(await this.write('addComment', { id, text, ...given({ author }) }, options));
	}

	async editComment(
		id: string,
		commentId: string,
		text: string,
		options?: WriteOptions
	): Promise<BackendCommentEdit> {
		return this.withTask(await this.write('editComment', { id, commentId, text }, options));
	}

	async removeComment(id: string, commentId: string, options?: WriteOptions): Promise<BackendCommentChange> {
		return this.withTask(await this.write('removeComment', { id, commentId }, options));
	}

	setPriority(id: string, priority: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.written('setPriority', { id, priority }, options);
	}

	clearPriority(id: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.written('clearPriority', { id }, options);
	}

	async setAssignee(id: string, assignee: string, options?: SetAssigneeOptions): Promise<WrittenRecord> {
		// The operation has no force field: naming the holder that is there is how a forced set passes a live lease.
		const expected =
			options?.expected === undefined && options?.force === true
				? ((await this.get(id)).assignee ?? null)
				: options?.expected;
		return this.written('setAssignee', { id, assignee, ...given({ expected }) }, options);
	}

	clearAssignee(id: string, options?: WriteOptions): Promise<WrittenRecord> {
		return this.written('clearAssignee', { id }, options);
	}

	async claim(id: string, input: BackendClaimInput): Promise<BackendClaimResult> {
		const { expectedRevision, stamp, expected, ...request } = input;
		if (expected !== undefined) {
			throw new InvalidTaskFieldError(
				'assignee',
				'--expected cannot be combined with a lease on a remote project: the claim operation cannot carry it, so it would not be atomic',
				'Drop --expected, or read the holder (task show <id>) and take it over with --force.'
			);
		}
		return this.withTask(await this.write('claim', { id, ...request }, given({ expectedRevision, stamp })));
	}

	async release(id: string, options: ReleaseOptions = {}): Promise<BackendReleaseResult> {
		const { claimedBy, force } = options;
		return this.withTask(await this.write('release', { id, ...given({ claimedBy, force }) }, options));
	}

	addAttachments(_id: string, _attachments: readonly CommentAttachment[]): Promise<WrittenRecord> {
		return Promise.resolve().then(() => this.refuseFiles('attaching files to a task', 'taskAttachments'));
	}

	async deleteTask(id: string, options?: WriteOptions): Promise<boolean> {
		return (await this.write('deleteTasks', { ids: [id] }, options)).deleted.length > 0;
	}

	deleteTasks(ids: readonly string[], options?: StampOptions): Promise<BackendDeleteResult> {
		return this.call('deleteTasks', { ids: [...ids] }, options?.stamp);
	}

	syncLabels(options: { dryRun?: boolean }): Promise<LabelSyncReport> {
		return this.call('syncLabels', options);
	}
}
