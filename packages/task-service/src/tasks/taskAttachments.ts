import * as path from 'node:path';

import { UnsupportedByBackendError, checkAttachments } from '@wadeck-app/task-core';
import type { CommentAttachment, TaskAttachmentView, TaskRecord } from '@wadeck-app/task-core';

import type { TaskServiceContext } from '../context/context.js';
import { plain } from './plainRecord.js';

/**
 * Refuses, before anything is written, a project whose storage does not keep files with a task (capability `taskAttachments`: only
 * the local storage, D57). The files of a comment are a separate capability (`commentAttachments`).
 */
export function requireTaskAttachments(ctx: TaskServiceContext): void {
	if (ctx.store.capabilities.taskAttachments !== true || ctx.store.kind !== 'local') {
		throw new UnsupportedByBackendError(
			ctx.store.kind,
			'attaching files to a task',
			'taskAttachments',
			`The ${ctx.store.kind} storage strategy keeps no file with a task. Use a project with the local strategy (no strategy section in its config.yml), or attach the image to a comment on a github or gitlab project (task comment <id> <text> --attach <file>).`
		);
	}
}

/**
 * The checks that need no write, in the order a caller wants them (before a create): the storage keeps files, and every file obeys the
 * rules (count, size, extension, mime, duplicates). Nothing is written when one fails.
 */
export function checkTaskAttachments(ctx: TaskServiceContext, attachments: readonly CommentAttachment[]): void {
	requireTaskAttachments(ctx);
	checkAttachments(attachments);
}

/** Stores the files with the task (no comment, no event). The files are read by the adapter: this function touches no file of the caller. */
export async function attachFiles(
	ctx: TaskServiceContext,
	input: { id: string; attachments: readonly CommentAttachment[] }
): Promise<{ task: TaskRecord }> {
	checkTaskAttachments(ctx, input.attachments);
	const before = await ctx.store.resolve(input.id);
	return { task: plain(await ctx.store.addAttachments!(before.id, input.attachments)) };
}

/** The attachments of a task with the absolute path of each file on this machine; empty when it has none. */
export function attachmentViews(ctx: TaskServiceContext, task: Pick<TaskRecord, 'attachments'>): TaskAttachmentView[] {
	return (task.attachments ?? []).map(a => ({ ...a, path: path.join(ctx.storage.dataDir, ...a.file.split('/')) }));
}
