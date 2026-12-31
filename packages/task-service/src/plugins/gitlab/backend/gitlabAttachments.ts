// The images of a comment on GitLab: stored in the project itself (`POST /projects/:id/uploads`, multipart field `file`), then named in
// the comment as markdown with the project-relative address GitLab answers (`/uploads/<32 hex>/<name>`). One request per image, no id
// to read first (unlike github). The endpoint is part of the documented REST API, but an upload cannot be removed through it: when a
// later step fails the images stay in the project, unreferenced, and the typed error says so.
import { BackendRejectedError, RateLimitedError, altOf } from '@wadeck-app/task-core';
import type { CommentAttachment, UploadedAttachment } from '@wadeck-app/task-core';

import { GitLabHttpError } from '../api/gitlabClient.js';
import type { GitLabClient } from '../api/gitlabClient.js';

const noun = (count: number): string => `${count} image${count === 1 ? '' : 's'}`;

/** What is left in the project when a later step fails: an upload cannot be removed. */
export function orphanNote(uploaded: readonly UploadedAttachment[]): string {
	return uploaded.length === 0
		? 'Nothing was uploaded.'
		: `${noun(uploaded.length)} already uploaded (${uploaded.map(item => item.name).join(', ')}) stay in the GitLab project, unreferenced: an upload cannot be removed.`;
}

/** An address of the final length, to measure a comment body before anything is uploaded: `/uploads/` + 32 hex + `/` + the file name. */
export function placeholderUrl(name: string): string {
	return `/uploads/${'0'.repeat(32)}/${name}`;
}

/** The refusal of one upload, as the typed error that names the file, the status and the next step. Other failures are returned unchanged. */
function uploadFailure(
	error: unknown,
	attachment: CommentAttachment,
	project: string,
	uploaded: readonly UploadedAttachment[]
): unknown {
	const note = `No comment was posted. ${orphanNote(uploaded)}`;
	if (error instanceof RateLimitedError) {
		return new BackendRejectedError(
			'gitlab',
			'uploadAttachment',
			`GitLab refused the upload of "${attachment.name}" (HTTP 429, rate limit)`,
			`${error.retryAt === undefined ? 'Wait at least a minute' : `Retry after ${error.retryAt.toISOString()}`} and run the command again. ${note}`
		);
	}
	if (!(error instanceof GitLabHttpError)) return error;
	const reason = [error.detail, ...error.errors].filter(text => text !== '').join('; ');
	if (error.status === 400 || error.status === 413 || error.status === 422) {
		return new BackendRejectedError(
			'gitlab',
			'uploadAttachment',
			`GitLab refused the upload of "${attachment.name}" (HTTP ${error.status}${reason === '' ? '' : `: ${reason}`})`,
			`Check that "${attachment.name}" is a valid ${attachment.mimeType} image within the size limit of the GitLab instance, then try again. ${note}`
		);
	}
	return new BackendRejectedError(
		'gitlab',
		'uploadAttachment',
		`GitLab answered HTTP ${error.status} to the upload of "${attachment.name}"${reason === '' ? '' : `: ${reason}`}`,
		`Check that the token may upload to ${project} (task storage check -p <project>); try again later or leave --attach out. ${note}`
	);
}

/** Uploads the images one after the other, in order. The first refusal stops it with the typed error (the earlier uploads are named in it). */
export async function uploadAttachments(
	client: GitLabClient,
	projectPath: string,
	project: string,
	attachments: readonly CommentAttachment[]
): Promise<UploadedAttachment[]> {
	const uploaded: UploadedAttachment[] = [];
	for (const attachment of attachments) {
		try {
			const { url } = await client.upload(`${projectPath}/uploads`, {
				name: attachment.name,
				mimeType: attachment.mimeType,
				bytes: attachment.bytes,
			});
			uploaded.push({ name: attachment.name, alt: altOf(attachment), url });
		} catch (error) {
			throw uploadFailure(error, attachment, project, uploaded);
		}
	}
	return uploaded;
}
