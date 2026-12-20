// The client side of the remote strategy: a TaskBackend whose every operation is one request of the protocol (task-core/remote) sent
// through a transport plugin. The server stores the tasks (the LOCAL backend behind `task serve`), so what a caller sees is what a local
// project gives: the typed errors come back as the same classes (wireErrors.decodeWireError), `revision` / `expectedRevision` travel as
// the record field and the If-Match header, and the queue events are raised by the server (capabilities.events: 'server').
// Nothing here parses a URL, opens a socket or reads a token: that is the transport's.
import {
	BackendRejectedError,
	DEFAULT_MAX_HOPS,
	EVENTS_HEADER,
	EVENTS_SUPPRESS,
	HOPS_HEADER,
	HOP_LIMIT_HINT,
	PROTOCOL_HEADER,
	PROTOCOL_MAX,
	PROTOCOL_MIN,
	PROTOCOL_VERSION,
	REMOTE_CAPABILITIES,
	RemoteIncompatibleError,
	RemoteProjectMismatchError,
	RemoteUnreachableError,
	TaskNotFoundError,
	UnsupportedByBackendError,
	buildRequest,
	decodeWireError,
	hopLimitMessage,
	nextHops,
	normalizeClaimRequest,
	routeFor,
} from '@wadeck-app/task-core';
import type {
	BackendCapabilities,
	BackendClaimInput,
	BackendClaimResult,
	AddCommentOptions,
	BackendCommentChange,
	BackendCommentEdit,
	BackendReleaseResult,
	CreateTaskInput,
	EventsOutcome,
	KeyedCreateResult,
	LabelCount,
	LinkType,
	ListQuery,
	Page,
	ReleaseOptions,
	ProtocolOperation,
	ServerInfo,
	TaskBackend,
	TaskLink,
	TaskLinks,
	TaskStatus,
	TaskSummary,
	TaskTreeNode,
	VersionedRecord,
	WriteEnvelope,
	WriteOptions,
} from '@wadeck-app/task-core';

import type { ReadNotice, TransportInstance } from '../kinds.js';

export interface RemoteBackendOptions {
	transport: TransportInstance;
	/** The project the config expects the server to serve (id, unique id prefix of 4+ characters, or name). Checked at the first call. */
	expectedProject?: string;
	/** Ask the server not to raise the events of the writes (a migration). */
	suppressEvents?: boolean;
	/** Receives what the user should know without a failure (an event the server could not deliver). */
	notice?: (notice: ReadNotice) => void;
	/** Names the project in messages. */
	projectName?: string;
	/** The most task servers a request of this client may cross, this one included. Default {@link DEFAULT_MAX_HOPS}. */
	maxHops?: number;
}

/** The project reference of the config against what the server answers: id, id prefix (4+ characters) or name, case-insensitive. */
export function serverServes(expected: string, served: { id?: string; name: string }): boolean {
	const wanted = expected.trim().toLowerCase();
	if (wanted === served.name.toLowerCase()) return true;
	const id = served.id?.toLowerCase();
	return id !== undefined && (wanted === id || (wanted.length >= 4 && id.startsWith(wanted)));
}

/** What a call of each operation added by protocol 2 is called in the message of a server that lacks it. */
const NEWER_FEATURES: Partial<Record<ProtocolOperation, string>> = {
	setPriority: 'setting a priority',
	clearPriority: 'clearing a priority',
	setAssignee: 'setting an assignee',
	clearAssignee: 'clearing an assignee',
	claim: 'claiming a task',
	release: 'releasing a task',
};

interface CallInput {
	params?: Record<string, string>;
	query?: Record<string, string | undefined>;
	body?: unknown;
	expectedRevision?: string;
	/** Told, for a write, whether the server answered the task of an earlier attempt (a keyed create that found its key). */
	onDuplicate?: (duplicate: boolean) => void;
}

function isInfo(value: unknown): value is ServerInfo {
	if (typeof value !== 'object' || value === null) return false;
	const { protocol, project, capabilities } = value as Partial<ServerInfo>;
	return (
		typeof protocol === 'object' &&
		protocol !== null &&
		typeof protocol.version === 'number' &&
		typeof project === 'object' &&
		project !== null &&
		typeof project.name === 'string' &&
		typeof capabilities === 'object' &&
		capabilities !== null
	);
}

export class RemoteBackend implements TaskBackend {
	readonly kind = 'remote' as const;
	private carried: BackendCapabilities = REMOTE_CAPABILITIES;
	/** What the server's own backend said it can do (info): a server over github does not claim what a local one does. */
	private served: BackendCapabilities | undefined;
	private handshake: Promise<void> | undefined;
	/** Whether the server keeps the journal of a keyed create (info.idempotentCreate); unknown until the first info. */
	private idempotentCreate: boolean | undefined;
	/** Whether the server stores the holder of a claim (info.claimHolder); unknown until the first info. */
	private claimHolder: boolean | undefined;

	constructor(private readonly options: RemoteBackendOptions) {}

	/**
	 * What this project can do. Priority, assignee and claim are protocol 2: once the server has said (info, or the refusal of one of
	 * them) that it speaks only protocol 1, they read as unsupported, so the callers that gate on capabilities fail early and clearly.
	 */
	get capabilities(): BackendCapabilities {
		return this.carried;
	}

	/** What an `info` answer tells: the capabilities of the served backend, and whether the server can keep a keyed create safe. */
	private noteInfo(info: ServerInfo): void {
		this.learn(info.protocol, info.capabilities);
		this.idempotentCreate = info.idempotentCreate === true;
		this.claimHolder = info.claimHolder === true;
	}

	/**
	 * Narrows the capabilities to what the server's backend can do (`served`, from info) and to what a server of this protocol range
	 * can carry. The events are always the server's.
	 */
	private learn(range: { min: number; max: number } | undefined, served?: BackendCapabilities): void {
		if (served !== undefined) this.served = served;
		const base: BackendCapabilities =
			this.served === undefined
				? REMOTE_CAPABILITIES
				: // The protocol carries no file yet (stage C of dxv5n8p6): whatever the served storage keeps, this client refuses them.
					{ ...this.served, events: 'server', commentAttachments: false, taskAttachments: false };
		if (range === undefined) {
			this.carried = base;
			return;
		}
		this.carried = range.max < 2 ? { ...base, priority: false, assignee: false, claim: false } : base;
	}

	// ---- the one request path ----

	/** One exchange: build, send, check the answer is a task server's, decode a failure into its class, unwrap a write. */
	private async call<T>(op: ProtocolOperation, input: CallInput = {}): Promise<T> {
		if (op !== 'info') await this.checkProject();
		return this.exchange<T>(op, input);
	}

	private async exchange<T>(op: ProtocolOperation, input: CallInput): Promise<T> {
		const { transport } = this.options;
		const route = routeFor(op);
		const { method, path } = buildRequest(op, input.params, input.query);
		// The version of the route: a server that only speaks 1 still answers every request that existed in 1.
		// One more hop than the request this process is serving (none: 1). Refused here when over the limit: a loop never leaves the machine.
		const hops = nextHops();
		const maxHops = this.options.maxHops ?? DEFAULT_MAX_HOPS;
		if (hops > maxHops) {
			throw new BackendRejectedError(
				'remote',
				op,
				hopLimitMessage(
					hops,
					maxHops,
					`the remote strategy of project "${this.options.projectName ?? 'this project'}"`
				),
				HOP_LIMIT_HINT
			);
		}
		const headers: Record<string, string> = { [PROTOCOL_HEADER]: String(route.since), [HOPS_HEADER]: String(hops) };
		if (input.body !== undefined) headers['Content-Type'] = 'application/json';
		if (route.write && input.expectedRevision !== undefined) headers['If-Match'] = `"${input.expectedRevision}"`;
		if (route.write && this.options.suppressEvents === true) headers[EVENTS_HEADER] = EVENTS_SUPPRESS;

		const response = await transport.fetch(path, {
			method,
			headers,
			...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
		});
		const text = await response.text();
		let parsed: unknown;
		try {
			parsed = text === '' ? undefined : (JSON.parse(text) as unknown);
		} catch {
			parsed = undefined;
		}
		if (!response.ok) {
			throw this.naming(decodeWireError(response.status, parsed, { url: transport.baseUrl, operation: op }), op);
		}
		const version = Number(response.headers.get('x-task-protocol'));
		if (!Number.isInteger(version) || version < PROTOCOL_MIN || version > PROTOCOL_MAX) {
			throw response.headers.get('x-task-protocol') === null
				? new RemoteUnreachableError(
						transport.baseUrl,
						'the answer carries no X-Task-Protocol header: this is not a task server (another service answers at this address?)'
					)
				: new RemoteIncompatibleError(transport.baseUrl, PROTOCOL_VERSION, undefined);
		}
		if (!route.write) return parsed as T;
		const envelope = parsed as WriteEnvelope<T> | undefined;
		if (envelope === undefined || typeof envelope !== 'object' || !('result' in envelope)) {
			throw new RemoteIncompatibleError(transport.baseUrl, PROTOCOL_VERSION, undefined);
		}
		this.relayEvents(envelope.events, op);
		input.onDuplicate?.(envelope.duplicate === true);
		return envelope.result;
	}

	/** A server that does not know a route of protocol 2 says so by feature: what could not be done, and which machine to update. */
	private naming(error: Error, op: ProtocolOperation): Error {
		const feature = NEWER_FEATURES[op];
		if (feature === undefined || !(error instanceof RemoteIncompatibleError)) return error;
		this.learn(error.serverProtocol);
		return new RemoteIncompatibleError(error.url, routeFor(op).since, error.serverProtocol, feature);
	}

	/** The server saved the change; an event it could not hand to its queue is the user's to know (and to replay on the server). */
	private relayEvents(events: EventsOutcome | undefined, op: ProtocolOperation): void {
		if (events === undefined || this.options.notice === undefined) return;
		for (const item of events.undelivered) {
			const where = RemoteUnreachableError.hostOf(this.options.transport.baseUrl);
			this.options.notice({
				kind: 'events',
				text: `the change is saved on ${where}, but the server could not deliver the event ${item.event} to its queue (${item.reason})${
					item.status === 'unknown'
						? '; it MAY have been recorded: check queue history on that machine before replaying it'
						: '; the event was not recorded: replay it on that machine (see its task log)'
				} [${op}]`,
			});
		}
	}

	/** With `expectedProject`, the first call asks the server which project it serves and refuses a different one. */
	private checkProject(): Promise<void> {
		const expected = this.options.expectedProject;
		if (expected === undefined) return Promise.resolve();
		this.handshake ??= this.exchange<ServerInfo>('info', {}).then(info => {
			if (!isInfo(info))
				throw new RemoteIncompatibleError(this.options.transport.baseUrl, PROTOCOL_VERSION, undefined);
			this.noteInfo(info);
			if (!serverServes(expected, info.project)) {
				throw new RemoteProjectMismatchError(this.options.transport.baseUrl, expected, info.project);
			}
		});
		// A failed handshake is not remembered: the next call asks again (the server may have been started meanwhile).
		this.handshake.catch(() => {
			this.handshake = undefined;
		});
		return this.handshake;
	}

	/** `GET /v1/info`, validated: who the server is, what it serves. Used by `strategy check`. */
	async info(): Promise<ServerInfo> {
		const info = await this.exchange<unknown>('info', {});
		if (!isInfo(info)) {
			throw new RemoteIncompatibleError(this.options.transport.baseUrl, PROTOCOL_VERSION, undefined);
		}
		this.noteInfo(info);
		return info;
	}

	// ---- reads: records ----
	async list(): Promise<TaskSummary[]> {
		return (await this.call<{ items: TaskSummary[] }>('list')).items;
	}

	listPage(query: ListQuery = {}): Promise<Page<TaskSummary>> {
		return this.call('listPage', { body: query });
	}

	get(id: string): Promise<VersionedRecord> {
		return this.call('get', { params: { id } });
	}

	async getMany(ids: readonly string[]): Promise<VersionedRecord[]> {
		if (ids.length === 0) return [];
		return (await this.call<{ items: VersionedRecord[] }>('getMany', { body: { ids } })).items;
	}

	findByPrefix(prefix: string): Promise<VersionedRecord> {
		return this.call('findByPrefix', { params: { prefix } });
	}

	resolve(prefix: string): Promise<VersionedRecord> {
		// One request either way (the server answers the whole record of its own backend): no route of its own in protocol v1.
		return this.findByPrefix(prefix);
	}

	async listLabels(): Promise<LabelCount[]> {
		return (await this.call<{ items: LabelCount[] }>('listLabels')).items;
	}

	// ---- reads: graph ----
	getLinks(id: string): Promise<TaskLinks> {
		return this.call('getLinks', { params: { id } });
	}

	getLinksLenient(id: string): Promise<{ links: TaskLinks; dangling: TaskLink[] }> {
		return this.call('getLinksLenient', { params: { id } });
	}

	/** Computed here from the links: a predicate cannot travel, and the answer is the same as the store's. */
	async getOpenBlockers(id: string, isTerminal: (status: TaskStatus) => boolean): Promise<TaskSummary[]> {
		// A dangling blockedBy link blocks nothing: the lenient read skips it.
		return (await this.getLinksLenient(id)).links.blockedBy.filter(task => !isTerminal(task.status));
	}

	/** Computed here from the index (a predicate cannot travel), by the store's own rule. */
	async getUnblockedBy(blockerId: string, isTerminal: (status: TaskStatus) => boolean): Promise<TaskSummary[]> {
		const tasks = await this.list();
		const byId = new Map(tasks.map(task => [task.id, task]));
		const blocker = byId.get(blockerId);
		if (blocker === undefined) throw new TaskNotFoundError(blockerId);
		if (!isTerminal(blocker.status)) return [];
		return tasks.filter(task => {
			const blockerIds = (task.links ?? [])
				.filter(link => link.type === ('blockedBy' as LinkType))
				.map(link => link.target);
			return (
				blockerIds.includes(blockerId) &&
				!isTerminal(task.status) &&
				blockerIds.every(other => {
					const found = byId.get(other);
					return found !== undefined && isTerminal(found.status);
				})
			);
		});
	}

	async getChildren(id: string): Promise<TaskSummary[]> {
		return (await this.call<{ items: TaskSummary[] }>('getChildren', { params: { id } })).items;
	}

	getTree(id: string): Promise<TaskTreeNode> {
		return this.call('getTree', { params: { id } });
	}

	/** With a predicate the forest is read whole and pruned here, by the store's rule: a node stays if it matches or one of its descendants does. */
	async getForest(
		options: { parentId?: string; predicate?: (task: TaskSummary) => boolean } = {}
	): Promise<TaskTreeNode[]> {
		const { parentId, predicate } = options;
		const roots = (
			await this.call<{ items: TaskTreeNode[] }>('getForest', {
				query: { parentId },
			})
		).items;
		if (predicate === undefined) return roots;
		const prune = (node: TaskTreeNode): TaskTreeNode | undefined => {
			const children = node.children.map(prune).filter((child): child is TaskTreeNode => child !== undefined);
			return children.length > 0 || predicate(node) ? { ...node, children } : undefined;
		};
		return roots.map(prune).filter((node): node is TaskTreeNode => node !== undefined);
	}

	async getDescendants(id: string): Promise<TaskSummary[]> {
		return (await this.call<{ items: TaskSummary[] }>('getDescendants', { params: { id } })).items;
	}

	getFullTree(id: string): Promise<TaskTreeNode> {
		return this.call('getFullTree', { params: { id } });
	}

	async getAncestors(id: string): Promise<TaskSummary[]> {
		return (await this.call<{ items: TaskSummary[] }>('getAncestors', { params: { id } })).items;
	}

	// ---- writes: fields ----
	create(input: CreateTaskInput): Promise<VersionedRecord> {
		return this.call('create', { body: input });
	}

	/**
	 * A create that survives a retry: the SERVER keeps the journal (it is the single writer), so the key travels in the body. A server
	 * that does not say it keeps one is not sent the key at all (its strict body check would answer 400, and a keyless send would
	 * give up the safety the caller asked for): nothing is created, and the fix names the machine to update.
	 */
	async createKeyed(input: CreateTaskInput, idempotencyKey: string): Promise<KeyedCreateResult> {
		if (this.idempotentCreate === undefined) await this.info();
		if (this.idempotentCreate !== true) {
			throw new BackendRejectedError(
				'remote',
				'create',
				`the task server at ${this.options.transport.baseUrl} does not keep an idempotency journal (it predates the idempotency key): the create was NOT sent`,
				'Update task on the machine that runs task serve to the same version as this machine, restart it, then run: task strategy check. Without --idempotency-key the create goes through, but a lost answer cannot be retried safely.'
			);
		}
		let duplicate = false;
		const task = await this.call<VersionedRecord>('create', {
			body: { ...input, idempotencyKey },
			onDuplicate: found => {
				duplicate = found;
			},
		});
		return { task, duplicate };
	}

	updateStatus(id: string, status: TaskStatus, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('updateStatus', { params: { id }, body: { status }, ...revision(options) });
	}

	setTitle(id: string, title: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('setTitle', { params: { id }, body: { title }, ...revision(options) });
	}

	setDescription(id: string, description: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('setDescription', { params: { id }, body: { description }, ...revision(options) });
	}

	setType(id: string, type: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('setType', { params: { id }, body: { type }, ...revision(options) });
	}

	clearType(id: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('clearType', { params: { id }, ...revision(options) });
	}

	addLabel(id: string, label: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('addLabel', { params: { id }, body: { label }, ...revision(options) });
	}

	removeLabel(id: string, label: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('removeLabel', { params: { id, label }, ...revision(options) });
	}

	setMeta(id: string, key: string, value: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('setMeta', { params: { id, key }, body: { value }, ...revision(options) });
	}

	removeMeta(id: string, key: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('removeMeta', { params: { id, key }, ...revision(options) });
	}

	// ---- writes: graph ----
	setParent(id: string, parentId: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('setParent', { params: { id }, body: { parentId }, ...revision(options) });
	}

	removeParent(id: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('removeParent', { params: { id }, ...revision(options) });
	}

	addLink(id: string, type: LinkType, targetId: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('addLink', { params: { id }, body: { type, targetId }, ...revision(options) });
	}

	removeLink(id: string, type: LinkType, targetId: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('removeLink', { params: { id, type, target: targetId }, ...revision(options) });
	}

	// ---- writes: comments ----
	addComment(id: string, text: string, options?: AddCommentOptions): Promise<BackendCommentChange> {
		if (options?.attachments !== undefined && options.attachments.length > 0) {
			// Refused here: the protocol has no field for them, and a server that ignored one would drop the image silently.
			return Promise.reject(
				new UnsupportedByBackendError(
					'remote',
					'addComment with attachments',
					'commentAttachments',
					'The remote strategy cannot carry images. Attach them on a project that uses the github strategy, or leave --attach out.'
				)
			);
		}
		return this.call('addComment', {
			params: { id },
			body: { text, ...(options?.author === undefined ? {} : { author: options.author }) },
			...revision(options),
		});
	}

	editComment(id: string, commentId: string, text: string, options?: WriteOptions): Promise<BackendCommentEdit> {
		return this.call('editComment', { params: { id, commentId }, body: { text }, ...revision(options) });
	}

	removeComment(id: string, commentId: string, options?: WriteOptions): Promise<BackendCommentChange> {
		return this.call('removeComment', { params: { id, commentId }, ...revision(options) });
	}

	// ---- writes: priority, assignee, claim (protocol 2) ----
	setPriority(id: string, priority: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('setPriority', { params: { id }, body: { priority }, ...revision(options) });
	}

	clearPriority(id: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('clearPriority', { params: { id }, ...revision(options) });
	}

	setAssignee(id: string, assignee: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('setAssignee', { params: { id }, body: { assignee }, ...revision(options) });
	}

	clearAssignee(id: string, options?: WriteOptions): Promise<VersionedRecord> {
		return this.call('clearAssignee', { params: { id }, ...revision(options) });
	}

	/**
	 * The SERVER decides the time: only the length of the lease travels (`leaseUntil - now` of the caller), never an instant, so a client
	 * whose clock is wrong still gives a right lease. The input is checked here first, with the rules of the store, so a bad request
	 * fails with the same error and without a round trip. The answer is the server's record, outcome and previous holder.
	 */
	async claim(id: string, input: BackendClaimInput): Promise<BackendClaimResult> {
		const { expectedRevision, ...request } = input;
		const normalized = normalizeClaimRequest(request);
		const leaseMs = Date.parse(normalized.leaseUntil) - Date.parse(normalized.now);
		// A server that predates the holder answers 400 to an unknown body key: it is not sent one, and the answer says so (the lease
		// still protects the claim, the dead-holder takeover does not apply to it).
		let holder = normalized.holder;
		const warnings: string[] = [];
		if (holder !== undefined) {
			if (this.claimHolder === undefined) await this.info();
			if (this.claimHolder !== true) {
				holder = undefined;
				warnings.push(
					`the task server at ${this.options.transport.baseUrl} predates the claim holder: the claim was written without it (only the end of the lease frees this task). Update task on the machine that runs task serve to the same version as this machine, restart it.`
				);
			}
		}
		const result = await this.call<BackendClaimResult>('claim', {
			params: { id },
			body: {
				assignee: normalized.assignee,
				leaseMs,
				...(holder === undefined ? {} : { holder }),
				...(normalized.force === true ? { force: true } : {}),
				...(normalized.renew === true ? { renew: true } : {}),
			},
			...revision({ expectedRevision }),
		});
		return warnings.length === 0 ? result : { ...result, warnings: [...(result.warnings ?? []), ...warnings] };
	}

	release(id: string, options: ReleaseOptions = {}): Promise<BackendReleaseResult> {
		return this.call('release', {
			params: { id },
			body: {
				...(options.assignee === undefined ? {} : { assignee: options.assignee }),
				...(options.force === true ? { force: true } : {}),
			},
			...revision(options),
		});
	}

	// ---- delete ----
	async deleteTask(id: string, options?: WriteOptions): Promise<boolean> {
		return (await this.call<{ deleted: boolean }>('deleteTask', { params: { id }, ...revision(options) })).deleted;
	}
}

function revision(options: WriteOptions | undefined): { expectedRevision?: string } {
	return options?.expectedRevision === undefined ? {} : { expectedRevision: options.expectedRevision };
}
