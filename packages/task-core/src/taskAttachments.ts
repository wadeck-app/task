// Files kept next to the data of a LOCAL task (D57): the record field, the folder layout and the naming. Pure: no file access.

/** One file attached to a task, as stored in the task file. The bytes live in `file`, under the data dir of the project. */
export interface TaskAttachment {
	/** Base name given by the user (`shot.png`). */
	name: string;
	/** Alternative text; the name when none was given. */
	alt: string;
	mimeType: string;
	/** Size in bytes. */
	size: number;
	/** ISO instant of the add. */
	addedAt: string;
	/** Path of the stored file relative to the data dir, with forward slashes (`attachments/<taskId>/1-shot.png`). */
	file: string;
	/** Set when the file was attached with a comment. */
	commentId?: string;
}

/** An attachment as read back: the stored entry plus where the file is on this machine. */
export interface TaskAttachmentView extends TaskAttachment {
	/** Absolute path of the file; absent for a backend that does not keep the bytes on this machine. */
	path?: string;
}

/** Folder holding the files of a task, relative to the data dir. */
export function attachmentFolder(taskId: string): string {
	return `attachments/${taskId}`;
}

/** Relative path of the n-th file (1-based, never reused) of a task: the number keeps two files with the same name apart. */
export function attachmentFile(taskId: string, sequence: number, name: string): string {
	return `${attachmentFolder(taskId)}/${sequence}-${name}`;
}

/** The next free sequence number: one above the highest already used (a removed file never frees its number). */
export function nextAttachmentSequence(existing: readonly TaskAttachment[]): number {
	let highest = 0;
	for (const entry of existing) {
		const match = /\/(\d+)-[^/]*$/.exec(entry.file);
		if (match !== null) {
			highest = Math.max(highest, Number(match[1]));
		}
	}
	return highest + 1;
}
