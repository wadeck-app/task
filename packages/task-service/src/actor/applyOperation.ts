// One delivered operation, run as the use case the CLI would run for it, on the storage of the project.
import { CommentNotFoundError, TaskConflictError, TaskNotFoundError } from '@wadeck-app/task-core';
import type { OperationStamp, TaskBackend, TaskSummary } from '@wadeck-app/task-core';

import type { TaskServiceContext } from '../context/context.js';
import { readSharedConfig } from '../projects/projectConfig.js';
import { noteSenderConfig, recordDivergence } from '../storage/nodeState.js';
import { createTask } from '../tasks/write/createTask.js';
import { attachFiles } from '../tasks/write/taskAttachments.js';
import { applyConfigSync } from './applyConfigSync.js';
import { classifyActorFailure } from './actorFailure.js';
import { addComment, editComment, removeComment } from '../tasks/write/comments.js';
import { executeDelete } from '../tasks/write/deleteTasks.js';
import { removeParent, setParent } from '../tasks/relations/hierarchy.js';
import { linkTasks, unlinkTasks } from '../tasks/relations/links.js';
import { setStatus } from '../tasks/write/setStatus.js';
import { setTaskText } from '../tasks/write/setTaskText.js';
import { clearTaskAssignee, setTaskAssignee } from '../tasks/assignment/taskAssignee.js';
import { claimUntil, releaseTask } from '../tasks/assignment/taskClaim.js';
import { addLabel, removeLabel, setMeta, setType, unsetMeta, unsetType } from '../tasks/write/taskFields.js';
import { clearTaskPriority, setTaskPriority } from '../tasks/assignment/taskPriority.js';
import type { TaskEvent } from '../events/events.js';
import type { ParsedActorInput } from './actorInput.js';
import { recordedBackend } from './recordedBackend.js';
import type { RecordedReads } from './recordedBackend.js';

export type { RecordedReads };

export interface ApplyOutcome {
	events: TaskEvent[];
	/** Something worth saying in the answer (a duplicate create). */
	note?: string;
	/** Something this node must log (another config on the sender). */
	warning?: string;
}

async function run(ctx: TaskServiceContext, message: ParsedActorInput, stamp: OperationStamp): Promise<ApplyOutcome> {
	switch (message.operation) {
		case 'create': {
			const { title, description, status, parentId, priority, requester, notBefore, idempotencyKey } =
				message.input;
			const { attachments } = message.input;
			const created = await createTask(
				ctx,
				{ title, description, parent: parentId, priority, requester, notBefore, attachments },
				{ idempotencyKey, status, operationId: stamp.id, operationAt: stamp.at }
			);
			return {
				events: created.events,
				...(created.duplicate === true ? { note: `duplicate: the task is ${created.task.id}` } : {}),
			};
		}
		case 'addAttachments':
			await attachFiles(ctx, message.input);
			return { events: [] };
		case 'updateStatus':
			return setStatus(ctx, message.input);
		case 'setText':
			return setTaskText(ctx, message.input);
		case 'setType':
			return setType(ctx, message.input);
		case 'clearType':
			return unsetType(ctx, message.input);
		case 'addLabel':
			return addLabel(ctx, message.input);
		case 'removeLabel':
			return removeLabel(ctx, message.input);
		case 'setMeta':
			return setMeta(ctx, message.input);
		case 'removeMeta':
			return unsetMeta(ctx, message.input);
		case 'setParent':
			return setParent(ctx, { id: message.input.id, parent: message.input.parentId });
		case 'removeParent':
			return removeParent(ctx, message.input);
		case 'addLink':
		case 'removeLink': {
			const { id, type, targetId } = message.input;
			const change = message.operation === 'addLink' ? linkTasks : unlinkTasks;
			return change(ctx, { id, type, target: targetId });
		}
		case 'addComment':
			return addComment(ctx, message.input);
		case 'editComment':
			return editComment(ctx, message.input);
		case 'removeComment':
			return removeComment(ctx, message.input);
		case 'setPriority':
			return setTaskPriority(ctx, message.input);
		case 'clearPriority':
			return clearTaskPriority(ctx, message.input);
		case 'setAssignee':
			return setTaskAssignee(ctx, message.input);
		case 'clearAssignee':
			return clearTaskAssignee(ctx, message.input);
		// The instants of the message, never the clock of this node: every node judges the claim the same.
		case 'claim':
			return claimUntil(ctx, message.input);
		case 'release':
			return releaseTask(ctx, message.input);
		case 'syncConfig':
			return { events: [], note: await applyConfigSync(ctx, message.input.config) };
		case 'deleteTasks': {
			// The whole set is checked before the first deletion.
			const present = await ctx.store.list();
			const tasks = message.input.ids.map((id): TaskSummary => {
				const task = present.find(candidate => candidate.id === id);
				if (task === undefined) throw new TaskNotFoundError(id);
				return task;
			});
			return executeDelete(ctx, { tasks, notFound: [], orphanCount: 0, danglingLinkCount: 0 });
		}
	}
}

/**
 * A refusal because what the message asks for already holds here: this node ends like one that applied it (two senders proposed the
 * same change), so it lacks nothing. Any other refusal may mean this node holds something else, and is recorded.
 */
async function alreadyHolds(store: TaskBackend, message: ParsedActorInput, error: unknown): Promise<boolean> {
	const conflict = error instanceof TaskConflictError;
	switch (message.operation) {
		case 'updateStatus':
			return conflict && (await store.get(message.input.id)).status === message.input.status;
		case 'removeParent':
			return conflict && (await store.get(message.input.id)).parentId === undefined;
		case 'addLink':
		case 'removeLink': {
			if (!conflict) return false;
			const { id, type, targetId } = message.input;
			const linked = ((await store.get(id)).links ?? []).some(l => l.type === type && l.target === targetId);
			return linked === (message.operation === 'addLink');
		}
		case 'removeComment':
			// The task is here (a missing one is another error): the comment is gone, as asked.
			return error instanceof CommentNotFoundError;
		case 'deleteTasks': {
			// One missing id refuses the whole set: only "all of them are gone" leaves nothing undone.
			const present = new Set((await store.list()).map(t => t.id));
			return error instanceof TaskNotFoundError && message.input.ids.every(id => !present.has(id));
		}
		// Nobody can tell a lost race from a split here: the sender is told, this node stays quiet.
		case 'claim':
		case 'release':
			return conflict;
		default:
			return false;
	}
}

/**
 * Applies `message` on `ctx.store` with the imposed identity `stamp`. `saved` is the record of an earlier attempt at the same
 * message, `beforeFirstWrite` saves this one. A failure that stored part of the operation carries its events
 * (CreatedTaskIncompleteError, PartialDeleteError).
 */
export async function applyActorOperation(
	ctx: TaskServiceContext,
	message: ParsedActorInput,
	options: {
		stamp: OperationStamp;
		saved?: RecordedReads;
		/** The hash of the sender's shareable config, when the message carries one. */
		senderConfigHash?: string;
		beforeFirstWrite: (reads: RecordedReads) => void;
	}
): Promise<ApplyOutcome> {
	const store = recordedBackend(ctx.store, options);
	const { stamp, senderConfigHash } = options;
	let outcome: ApplyOutcome;
	try {
		outcome = await run({ ...ctx, store }, message, stamp);
	} catch (error) {
		// The sender accepted it: this node keeps showing its refusal, other machines may have applied the message.
		const failure = classifyActorFailure(error);
		if (failure.result === 'refused' && !(await alreadyHolds(ctx.store, message, error))) {
			recordDivergence(ctx.storage.dataDir, {
				operationId: stamp.id,
				operation: message.operation,
				at: stamp.at,
				reason: failure.reason,
			});
		}
		throw error;
	}
	const warning =
		senderConfigHash === undefined
			? undefined
			: noteSenderConfig(ctx.storage.dataDir, {
					senderHash: senderConfigHash,
					// Read again: a config sync just changed it.
					localHash: readSharedConfig(ctx.storage).hash,
					operationId: stamp.id,
					at: stamp.at,
				});
	const { events, note } = outcome;
	return { events, ...(note === undefined ? {} : { note }), ...(warning === undefined ? {} : { warning }) };
}
