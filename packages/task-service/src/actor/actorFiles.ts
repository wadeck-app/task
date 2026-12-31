// The files of a delivered message: read from where the delivering layer put them (read-only, gone after `done`), checked against
// what the signed message declares, then handed to the use case, whose storage copies them before the answer.
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';

import { ATTACHMENT_MAX_BYTES, messageAttachment } from '@wadeck-app/task-core';
import type { CommentAttachment } from '@wadeck-app/task-core';

import { ActorUnavailableError } from './actorInput.js';

export interface DeliveredFile {
	/** The declared name (task-core `encodeWireName`). */
	name: string;
	size: number;
	sha256: string;
	/** Absolute path on this machine. */
	path: string;
}

export function readDeliveredFiles(files: readonly DeliveredFile[]): CommentAttachment[] {
	return files.map((file, index) => {
		const unavailable = (why: string): ActorUnavailableError =>
			new ActorUnavailableError(
				`file ${index + 1} of the message ${why}: nothing written; then machine distribute retry task`
			);
		let bytes: Uint8Array;
		try {
			const { size } = fs.statSync(file.path);
			if (size !== file.size || size > ATTACHMENT_MAX_BYTES)
				throw unavailable(`has ${size} bytes, ${file.size} declared`);
			bytes = new Uint8Array(fs.readFileSync(file.path));
		} catch (error) {
			if (error instanceof ActorUnavailableError) throw error;
			throw unavailable(`cannot be read (${(error as NodeJS.ErrnoException).code ?? 'error'})`);
		}
		if (crypto.createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
			throw unavailable('does not have the declared sha256');
		}
		return messageAttachment({ name: file.name, bytes });
	});
}
