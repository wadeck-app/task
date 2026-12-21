// What the task server does for each operation of the protocol: calls the served project's backend and, for a write, derives the
// queue events the change produced. The server is the only place a remote project's events are raised (design R7), and it sees the
// port operations, not the use cases, so the events are derived from the record before and after.
//
// The names, the conditions and the payloads are the ones the use cases build for a local project (taskFields.ts, setStatus.ts,
// hierarchy.ts, links.ts, comments.ts, setTaskText.ts, createTask.ts, deleteTasks.ts); serverEvents.parity.test.ts runs the same
// scenario through both and compares them, so a change in one that is not in the other fails a test.
import type { TaskBackend, TaskResolvedConfig, VersionedRecord } from '@wadeck-app/task-core';
import { BackendRejectedError, TaskNotFoundError, UnsupportedByBackendError } from '@wadeck-app/task-core';

import type { TaskEvent, TaskProjectEnv } from '../events/events.js';
import {
	IdempotencyKeyReuseError,
	IdempotencyUncertainError,
	InvalidIdempotencyKeyError,
} from '../idempotency/idempotencyErrors.js';
import type { IdempotencyJournal } from '../idempotency/idempotencyJournal.js';
import { createWithJournal } from '../idempotency/idempotentCreate.js';
import { TaskClosedError } from '../tasks/taskClosedError.js';
import { taskKeyField } from '../tasks/taskKey.js';
import { taskDescription } from '../tasks/taskText.js';
import type { ValidInput } from './requestValidation.js';
import type { PortOperation } from '@wadeck-app/task-core';

export interface OperationContext {
	backend: TaskBackend;
	config: TaskResolvedConfig;
	/** `taskProjectId/Name/Path` of the SERVED project (the machine whose queue the events go to). */
	env: TaskProjectEnv;
	/** The registry key of the SERVED project (`TASK`): with it, events of a local / github / gitlab task carry `taskKey`. */
	projectKey?: string;
	/** The `If-Match` revision of a write, when the client sent one. */
	expectedRevision?: string;
	/**
	 * The clock of the SERVER. A claim starts at this instant and its lease ends this instant plus the length the client asked for: a
	 * client never sends a time (its clock may be wrong), only a duration.
	 */
	now: () => Date;
	/** The idempotency journal of the served project (a keyed create goes through it, whatever the storage behind). */
	journal?: IdempotencyJournal;
}

export interface OperationOutcome {
	result: unknown;
	/** A keyed create that found the task of an earlier attempt: `result` is that task and `events` is empty. */
	duplicate?: boolean;
	/** The events the change produced, in order; empty for a read and for a write that changed nothing. */
	events: TaskEvent[];
}

const none = (result: unknown): OperationOutcome => ({ result, events: [] });

const labelsOf = (record: VersionedRecord): string[] => record.labels ?? [];

/** `{ taskKey }` of a task of the served project: its key, else its id (see `taskKeyField`: the local use cases build the same). */
function keyField(
	backend: TaskBackend,
	projectKey: string | undefined,
	task: { id: string; number?: number }
): { taskKey: string } {
	return taskKeyField({ project: projectKey === undefined ? {} : { key: projectKey }, store: backend }, task);
}

function parentChanged(
	env: TaskProjectEnv,
	key: { taskKey?: string },
	taskId: string,
	oldParentId: string | undefined,
	newParentId: string | undefined
): TaskEvent[] {
	return oldParentId === newParentId
		? []
		: [{ name: 'onTaskParentChanged', payload: { taskId, ...key, oldParentId, newParentId, ...env } }];
}

const CAPABILITY_OF = {
	setPriority: 'priority',
	clearPriority: 'priority',
	setAssignee: 'assignee',
	clearAssignee: 'assignee',
	claim: 'claim',
	release: 'claim',
} as const;

/** An optional operation of the served backend; a backend that lacks it refuses with UnsupportedByBackendError, which the wire carries (422). */
function required<K extends keyof typeof CAPABILITY_OF>(backend: TaskBackend, name: K): NonNullable<TaskBackend[K]> {
	const operation = backend[name];
	if (typeof operation !== 'function') {
		throw new UnsupportedByBackendError(
			backend.kind,
			name,
			CAPABILITY_OF[name],
			`The project served here is stored on the ${backend.kind} backend, which does not offer ${CAPABILITY_OF[name]}; use another project or storage for it.`
		);
	}
	return operation.bind(backend) as NonNullable<TaskBackend[K]>;
}

/**
 * The keyed create of the served project. The refusals the CALLER can fix (a key that is not valid, reused for other content, whose
 * earlier attempt is in doubt) travel as `rejected` (400) with their text and hint; a damaged or full journal is the server's own
 * fault and stays an internal error with its message.
 */
async function keyedCreate(
	backend: TaskBackend,
	journal: IdempotencyJournal,
	key: string,
	input: ValidInput['create'] extends infer T ? Omit<NonNullable<T>, 'idempotencyKey'> : never
): ReturnType<typeof createWithJournal> {
	try {
		return await createWithJournal(
			{ journal, create: () => backend.create(input), get: id => backend.get(id) },
			key,
			input
		);
	} catch (error) {
		if (
			error instanceof InvalidIdempotencyKeyError ||
			error instanceof IdempotencyKeyReuseError ||
			error instanceof IdempotencyUncertainError
		) {
			throw new BackendRejectedError(
				backend.kind,
				'create',
				error.message,
				error.hint ?? 'Use a new idempotency key.'
			);
		}
		throw error;
	}
}

type Handler<K extends PortOperation> = (input: ValidInput[K], ctx: OperationContext) => Promise<OperationOutcome>;

const HANDLERS: { [K in PortOperation]: Handler<K> } = {
	// ---- reads ----
	list: async (_input, { backend }) => none({ items: await backend.list() }),
	listPage: async (input, { backend }) => none(await backend.listPage(input)),
	get: async ({ id }, { backend }) => none(await backend.get(id)),
	getMany: async ({ ids }, { backend }) => none({ items: await backend.getMany(ids) }),
	findByPrefix: async ({ prefix }, { backend }) => none(await backend.findByPrefix(prefix)),
	listLabels: async (_input, { backend }) => none({ items: await backend.listLabels() }),
	getLinks: async ({ id }, { backend }) => none(await backend.getLinks(id)),
	getLinksLenient: async ({ id }, { backend }) => none(await backend.getLinksLenient(id)),
	getChildren: async ({ id }, { backend }) => none({ items: await backend.getChildren(id) }),
	getTree: async ({ id }, { backend }) => none(await backend.getTree(id)),
	getForest: async (input, { backend }) =>
		none({ items: await backend.getForest(input.parentId === undefined ? {} : { parentId: input.parentId }) }),
	getDescendants: async ({ id }, { backend }) => none({ items: await backend.getDescendants(id) }),
	getFullTree: async ({ id }, { backend }) => none(await backend.getFullTree(id)),
	getAncestors: async ({ id }, { backend }) => none({ items: await backend.getAncestors(id) }),

	// ---- writes ----
	create: async (input, { backend, env, journal, projectKey }) => {
		const { idempotencyKey, ...toStore } = input;
		let task: VersionedRecord;
		if (idempotencyKey === undefined) {
			task = await backend.create(toStore);
		} else {
			if (journal === undefined) {
				throw new Error('a keyed create reached the operations without the idempotency journal of the project');
			}
			const outcome = await keyedCreate(backend, journal, idempotencyKey, toStore);
			if (outcome.duplicate) return { result: outcome.task, events: [], duplicate: true };
			task = outcome.task;
		}
		return {
			result: task,
			events: [
				{
					name: 'onTaskCreated',
					payload: {
						taskId: task.id,
						...keyField(backend, projectKey, task),
						status: task.status,
						description: taskDescription(task),
						parentId: task.parentId,
						type: task.type,
						labels: labelsOf(task),
						...env,
					},
				},
			],
		};
	},

	updateStatus: async ({ id, status }, { backend, config, env, expectedRevision, projectKey }) => {
		const before = await backend.get(id);
		const task = await backend.updateStatus(id, status, writeOptions(expectedRevision));
		const events: TaskEvent[] = [
			{
				name: 'onStatusChange',
				payload: {
					taskId: task.id,
					...keyField(backend, projectKey, task),
					oldStatus: before.status,
					newStatus: task.status,
					status: task.status,
					type: task.type,
					labels: labelsOf(task),
					...env,
				},
			},
		];
		const isTerminal = (candidate: string): boolean => config.terminalStatuses.includes(candidate);
		if (isTerminal(task.status) && !isTerminal(before.status)) {
			for (const summary of await backend.getUnblockedBy(task.id, isTerminal)) {
				const record = await backend.get(summary.id);
				events.push({
					name: 'onTaskUnblocked',
					payload: {
						taskId: record.id,
						...keyField(backend, projectKey, record),
						blockerId: task.id,
						status: record.status,
						type: record.type,
						labels: labelsOf(record),
						...env,
					},
				});
			}
		}
		return { result: task, events };
	},

	setTitle: async ({ id, title }, { backend, env, expectedRevision, projectKey }) => {
		const before = await backend.get(id);
		const task = await backend.setTitle(id, title, writeOptions(expectedRevision));
		return {
			result: task,
			events:
				title === before.title
					? []
					: [
							{
								name: 'onTaskTextChanged',
								payload: {
									taskId: task.id,
									...keyField(backend, projectKey, task),
									field: 'title',
									oldValue: before.title,
									newValue: title,
									...env,
								},
							},
						],
		};
	},

	setDescription: async ({ id, description }, { backend, env, expectedRevision, projectKey }) => {
		const before = await backend.get(id);
		const task = await backend.setDescription(id, description, writeOptions(expectedRevision));
		// Same rule as setTaskText: a blank description is "none" (the body is the title again), and it only counts when the body changed.
		const newDescription = description.trim() === '' ? '' : description;
		const newBody = newDescription === '' ? before.title : newDescription;
		return {
			result: task,
			events:
				newBody === taskDescription(before)
					? []
					: [
							{
								name: 'onTaskTextChanged',
								payload: {
									taskId: task.id,
									...keyField(backend, projectKey, task),
									field: 'description',
									oldValue: before.description,
									newValue: newDescription,
									...env,
								},
							},
						],
		};
	},

	setType: async ({ id, type }, { backend, env, expectedRevision, projectKey }) => {
		const before = await backend.get(id);
		const task = await backend.setType(id, type, writeOptions(expectedRevision));
		return {
			result: task,
			events:
				before.type === type
					? []
					: [
							{
								name: 'onTaskTypeChanged',
								payload: {
									taskId: task.id,
									...keyField(backend, projectKey, task),
									oldType: before.type,
									newType: type,
									...env,
								},
							},
						],
		};
	},

	clearType: async ({ id }, { backend, env, expectedRevision, projectKey }) => {
		const before = await backend.get(id);
		const task = await backend.clearType(id, writeOptions(expectedRevision));
		return {
			result: task,
			events:
				before.type === undefined
					? []
					: [
							{
								name: 'onTaskTypeChanged',
								payload: {
									taskId: task.id,
									...keyField(backend, projectKey, task),
									oldType: before.type,
									newType: undefined,
									...env,
								},
							},
						],
		};
	},

	addLabel: async ({ id, label }, { backend, env, expectedRevision, projectKey }) => {
		const before = await backend.get(id);
		const task = await backend.addLabel(id, label, writeOptions(expectedRevision));
		return {
			result: task,
			events: labelsOf(before).includes(label)
				? []
				: [
						{
							name: 'onTaskLabelAdded',
							payload: { taskId: task.id, ...keyField(backend, projectKey, task), label, ...env },
						},
					],
		};
	},

	removeLabel: async ({ id, label }, { backend, env, expectedRevision, projectKey }) => {
		const before = await backend.get(id);
		const task = await backend.removeLabel(id, label, writeOptions(expectedRevision));
		return {
			result: task,
			events: labelsOf(before).includes(label)
				? [
						{
							name: 'onTaskLabelRemoved',
							payload: { taskId: task.id, ...keyField(backend, projectKey, task), label, ...env },
						},
					]
				: [],
		};
	},

	setMeta: async ({ id, key, value }, { backend, env, expectedRevision, projectKey }) => {
		const before = await backend.get(id);
		// Own property only: a key such as "constructor" must not read as already set.
		const oldValue = Object.hasOwn(before.meta ?? {}, key) ? before.meta![key] : undefined;
		const task = await backend.setMeta(id, key, value, writeOptions(expectedRevision));
		return {
			result: task,
			events:
				oldValue === value
					? []
					: [
							{
								name: 'onTaskMetaChanged',
								payload: {
									taskId: task.id,
									...keyField(backend, projectKey, task),
									key,
									oldValue,
									newValue: value,
									...env,
								},
							},
						],
		};
	},

	removeMeta: async ({ id, key }, { backend, env, expectedRevision, projectKey }) => {
		const before = await backend.get(id);
		const existed = Object.hasOwn(before.meta ?? {}, key);
		const task = await backend.removeMeta(id, key, writeOptions(expectedRevision));
		return {
			result: task,
			events: existed
				? [
						{
							name: 'onTaskMetaChanged',
							payload: {
								taskId: task.id,
								...keyField(backend, projectKey, task),
								key,
								oldValue: before.meta![key],
								newValue: undefined,
								...env,
							},
						},
					]
				: [],
		};
	},

	setParent: async ({ id, parentId }, { backend, env, expectedRevision, projectKey }) => {
		const before = await backend.get(id);
		const task = await backend.setParent(id, parentId, writeOptions(expectedRevision));
		return {
			result: task,
			events: parentChanged(env, keyField(backend, projectKey, task), task.id, before.parentId, task.parentId),
		};
	},

	removeParent: async ({ id }, { backend, env, expectedRevision, projectKey }) => {
		const before = await backend.get(id);
		const task = await backend.removeParent(id, writeOptions(expectedRevision));
		return {
			result: task,
			events: parentChanged(env, keyField(backend, projectKey, task), task.id, before.parentId, task.parentId),
		};
	},

	addLink: async ({ id, type, targetId }, { backend, env, expectedRevision, projectKey }) => {
		const task = await backend.addLink(id, type, targetId, writeOptions(expectedRevision));
		return {
			result: task,
			events: [
				{
					name: 'onTaskLinked',
					payload: { taskId: id, ...keyField(backend, projectKey, task), linkType: type, targetId, ...env },
				},
			],
		};
	},

	removeLink: async ({ id, type, targetId }, { backend, env, expectedRevision, projectKey }) => {
		const task = await backend.removeLink(id, type, targetId, writeOptions(expectedRevision));
		return {
			result: task,
			events: [
				{
					name: 'onTaskUnlinked',
					payload: { taskId: id, ...keyField(backend, projectKey, task), linkType: type, targetId, ...env },
				},
			],
		};
	},

	addComment: async ({ id, text, author }, { backend, env, expectedRevision, projectKey }) => {
		const { task, comment } = await backend.addComment(id, text, {
			...writeOptions(expectedRevision),
			...(author === undefined ? {} : { author }),
		});
		return {
			result: { task, comment },
			events: [
				{
					name: 'onTaskCommentAdded',
					payload: {
						taskId: task.id,
						...keyField(backend, projectKey, task),
						commentId: comment.id,
						text: comment.text,
						author: comment.author,
						...env,
					},
				},
			],
		};
	},

	editComment: async ({ id, commentId, text }, { backend, env, expectedRevision, projectKey }) => {
		const edit = await backend.editComment(id, commentId, text, writeOptions(expectedRevision));
		return {
			result: { task: edit.task, comment: edit.comment, oldText: edit.oldText, changed: edit.changed },
			events: edit.changed
				? [
						{
							name: 'onTaskCommentEdited',
							payload: {
								taskId: edit.task.id,
								...keyField(backend, projectKey, edit.task),
								commentId: edit.comment.id,
								oldText: edit.oldText,
								newText: edit.comment.text,
								...env,
							},
						},
					]
				: [],
		};
	},

	removeComment: async ({ id, commentId }, { backend, env, expectedRevision, projectKey }) => {
		const { task, comment } = await backend.removeComment(id, commentId, writeOptions(expectedRevision));
		return {
			result: { task, comment },
			events: [
				{
					name: 'onTaskCommentRemoved',
					payload: { taskId: task.id, ...keyField(backend, projectKey, task), commentId: comment.id, ...env },
				},
			],
		};
	},

	// ---- writes: priority, assignee, claim (protocol 2): the events of taskPriority.ts, taskAssignee.ts and taskClaim.ts ----
	setPriority: async ({ id, priority }, { backend, env, expectedRevision, projectKey }) => {
		const before = await backend.get(id);
		const task = await required(backend, 'setPriority')(id, priority, writeOptions(expectedRevision));
		return {
			result: task,
			events:
				before.priority === priority
					? []
					: [
							{
								name: 'onTaskPriorityChanged',
								payload: {
									taskId: task.id,
									...keyField(backend, projectKey, task),
									oldPriority: before.priority,
									newPriority: priority,
									...env,
								},
							},
						],
		};
	},

	clearPriority: async ({ id }, { backend, env, expectedRevision, projectKey }) => {
		const before = await backend.get(id);
		const task = await required(backend, 'clearPriority')(id, writeOptions(expectedRevision));
		return {
			result: task,
			events:
				before.priority === undefined
					? []
					: [
							{
								name: 'onTaskPriorityChanged',
								payload: {
									taskId: task.id,
									...keyField(backend, projectKey, task),
									oldPriority: before.priority,
									newPriority: undefined,
									...env,
								},
							},
						],
		};
	},

	setAssignee: async ({ id, assignee }, { backend, env, expectedRevision, projectKey }) => {
		const before = await backend.get(id);
		const task = await required(backend, 'setAssignee')(id, assignee, writeOptions(expectedRevision));
		return {
			result: task,
			events:
				before.assignee === assignee
					? []
					: [
							{
								name: 'onTaskAssigneeChanged',
								payload: {
									taskId: task.id,
									...keyField(backend, projectKey, task),
									oldAssignee: before.assignee,
									newAssignee: assignee,
									...env,
								},
							},
						],
		};
	},

	clearAssignee: async ({ id }, { backend, env, expectedRevision, projectKey }) => {
		const before = await backend.get(id);
		const task = await required(backend, 'clearAssignee')(id, writeOptions(expectedRevision));
		return {
			result: task,
			events:
				before.assignee === undefined
					? []
					: [
							{
								name: 'onTaskAssigneeChanged',
								payload: {
									taskId: task.id,
									...keyField(backend, projectKey, task),
									oldAssignee: before.assignee,
									newAssignee: undefined,
									...env,
								},
							},
						],
		};
	},

	claim: async (
		{ id, assignee, leaseMs, holder, force, renew },
		{ backend, config, env, expectedRevision, now, projectKey }
	) => {
		const found = await backend.get(id);
		// The store does not know statuses: a closed task is refused here, whatever force says (nothing written, no event).
		if (config.terminalStatuses.includes(found.status)) throw new TaskClosedError(found.id, found.status);
		const at = now();
		const claimed = await required(backend, 'claim')(id, {
			assignee,
			leaseUntil: new Date(at.getTime() + leaseMs).toISOString(),
			now: at.toISOString(),
			...(holder === undefined ? {} : { holder }),
			...(force === true ? { force: true } : {}),
			...(renew === true ? { renew: true } : {}),
			...writeOptions(expectedRevision),
		});
		// A renewal reads "from the holder to the holder"; a claim of a task whose own lease was over has no previous holder.
		const oldAssignee = claimed.outcome === 'renewed' ? claimed.task.assignee : claimed.previousAssignee;
		return {
			result: claimed,
			events: [
				{
					name: 'onTaskAssigneeChanged',
					payload: {
						taskId: claimed.task.id,
						...keyField(backend, projectKey, claimed.task),
						oldAssignee,
						newAssignee: claimed.task.assignee,
						outcome: claimed.outcome,
						...env,
					},
				},
			],
		};
	},

	release: async ({ id, assignee, force }, { backend, env, expectedRevision, projectKey }) => {
		const released = await required(backend, 'release')(id, {
			...(assignee === undefined ? {} : { assignee }),
			...(force === true ? { force: true } : {}),
			...writeOptions(expectedRevision),
		});
		return {
			result: released,
			events: [
				{
					name: 'onTaskAssigneeChanged',
					payload: {
						taskId: released.task.id,
						...keyField(backend, projectKey, released.task),
						oldAssignee: released.previousAssignee,
						newAssignee: undefined,
						outcome: 'released',
						...env,
					},
				},
			],
		};
	},

	deleteTask: async ({ id }, { backend, env, expectedRevision, projectKey }) => {
		// Read just before the deletion, as executeDelete does: what the task was and what its removal does to the others.
		let record: VersionedRecord;
		try {
			record = await backend.get(id);
		} catch (error) {
			if (error instanceof TaskNotFoundError) return { result: { deleted: false }, events: [] };
			throw error;
		}
		const present = await backend.list();
		const orphanedChildIds = present.filter(task => task.parentId === id).map(task => task.id);
		const removedLinkCount = present
			.filter(task => task.id !== id)
			.flatMap(task => task.links ?? [])
			.filter(link => link.target === id).length;
		const commentCount = record.comments?.length ?? 0;
		const deleted = await backend.deleteTask(id, writeOptions(expectedRevision));
		return {
			result: { deleted },
			events: deleted
				? [
						{
							name: 'onTaskDeleted',
							payload: {
								taskId: id,
								...keyField(backend, projectKey, record),
								description: taskDescription(record),
								status: record.status,
								parentId: record.parentId,
								orphanedChildIds,
								removedLinkCount,
								...(commentCount > 0 && { commentCount }),
								...env,
							},
						},
					]
				: [],
		};
	},
};

function writeOptions(expectedRevision: string | undefined): { expectedRevision?: string } {
	return expectedRevision === undefined ? {} : { expectedRevision };
}

/** Runs one operation of the protocol on the served project's backend. `input` has been validated for `op`. */
export function runOperation<K extends PortOperation>(
	op: K,
	input: ValidInput[K],
	context: OperationContext
): Promise<OperationOutcome> {
	return (HANDLERS[op] as Handler<K>)(input, context);
}
