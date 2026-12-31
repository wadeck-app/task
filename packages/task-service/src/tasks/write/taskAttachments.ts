import * as fs from 'node:fs';
import * as path from 'node:path';

import { UnsupportedByBackendError, checkAttachments } from '@wadeck-app/task-core';
import type { CommentAttachment, TaskAttachmentView, TaskRecord } from '@wadeck-app/task-core';

import type { TaskServiceContext } from '../../context/context.js';
import { plain } from '../shared/plainRecord.js';

/**
 * Refuses, before anything is written, a project whose storage does not keep files with a task (capability `taskAttachments`: the
 * local storage, D57, and a distributed one over it). The files of a comment are a separate capability (`commentAttachments`).
 */
export function requireTaskAttachments(ctx: TaskServiceContext): void {
	const keeps = ctx.store.kind === 'local' || ctx.store.kind === 'allowlist-distribute';
	if (ctx.store.capabilities.taskAttachments !== true || !keeps) {
		throw new UnsupportedByBackendError(
			ctx.store.kind,
			'attaching files to a task',
			'taskAttachments',
			ctx.store.kind === 'remote'
				? `Files do not travel through the remote storage: run it on the peer project: task attach <id> <file> -p ${String(ctx.resolvedStorage?.options['peer'] ?? '<peer>')}`
				: `The ${ctx.store.kind} storage keeps no file with a task. Use a project with the local storage (no storage section in its config.yml, or allowlist-distribute over local), or attach the image to a comment on a github or gitlab project (task comment <id> <text> --attach <file>).`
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

/** An attachment that cannot be served: no such number on the task, or its file is gone or outside the attachments folder. */
export class AttachmentNotFoundError extends Error {
	constructor(
		message: string,
		readonly hint: string
	) {
		super(message);
		this.name = 'AttachmentNotFoundError';
	}
}

/** The bytes of the n-th (1-based) attachment of a local task, with the type and name to serve them under. */
export async function readAttachment(
	ctx: TaskServiceContext,
	input: { id: string; n: string }
): Promise<{ bytes: Uint8Array; mimeType: string; name: string }> {
	const task = await ctx.store.findByPrefix(input.id);
	const views = attachmentViews(ctx, task);
	const position = Number(input.n);
	const entry = Number.isInteger(position) && position >= 1 ? views[position - 1] : undefined;
	if (entry?.path === undefined) {
		throw new AttachmentNotFoundError(
			`task ${task.id} has no attachment number ${input.n} (it has ${views.length})`,
			`List them with: task show ${task.id} (field attachments, numbered from 1 in that order).`
		);
	}
	// The path is rebuilt from the stored entry: a hand-edited task file must not serve a file outside the task's folder.
	const folder = path.resolve(ctx.storage.dataDir, 'attachments', task.id);
	if (!path.resolve(entry.path).startsWith(folder + path.sep)) {
		throw new AttachmentNotFoundError(
			`the stored path of attachment ${input.n} of task ${task.id} leaves its attachments folder`,
			'The task file was edited by hand: restore its attachments entry (file: attachments/<id>/<n>-<name>).'
		);
	}
	try {
		return { bytes: fs.readFileSync(entry.path), mimeType: entry.mimeType, name: entry.name };
	} catch {
		throw new AttachmentNotFoundError(
			`the file of attachment ${input.n} of task ${task.id} is missing on this machine (${entry.file})`,
			`Attach the image again with: task attach ${task.id} <file>`
		);
	}
}
