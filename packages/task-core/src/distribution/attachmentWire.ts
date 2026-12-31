// The files of a message: the delivering layer declares and moves them ({name, size, sha256}); no payload field names them, so the
// signed allow entries do not change. The one thing it cannot hold, the alternative text, travels IN the declared name
// (`shot.png#the alt`), with the characters a name may not have percent-encoded.
import { imageMimeOf } from '../tasks/commentAttachments.js';
import type { CommentAttachment } from '../tasks/commentAttachments.js';
import { InvalidCommentTextError } from '../tasks/taskComments.js';

/** The bound of the delivering layer on a declared name, in UTF-8 bytes. */
export const WIRE_NAME_MAX_BYTES = 255;

/** A file of a message: its declared name and bytes. */
export interface MessageFile {
	name: string;
	bytes: Uint8Array;
}

const escape = (text: string): string => text.replace(/[%#/\\\p{Cc}]/gu, char => encodeURIComponent(char));

export function encodeWireName(name: string, alt?: string): string {
	const wire = alt === undefined || alt === name ? escape(name) : `${escape(name)}#${escape(alt)}`;
	const bytes = Buffer.byteLength(wire, 'utf8');
	if (bytes > WIRE_NAME_MAX_BYTES) {
		throw new InvalidCommentTextError(
			`"${name}": its name and alt text take ${bytes} bytes in a distributed message, the limit is ${WIRE_NAME_MAX_BYTES}`,
			'Shorten the alt text (file#alt) or the file name. Nothing was sent.'
		);
	}
	return wire;
}

export function decodeWireName(wire: string): { name: string; alt?: string } {
	const hash = wire.indexOf('#');
	if (hash < 0) return { name: decodeURIComponent(wire) };
	return { name: decodeURIComponent(wire.slice(0, hash)), alt: decodeURIComponent(wire.slice(hash + 1)) };
}

/** The attachment a delivered file stands for. A name that is no image gets an empty mime type, which checkAttachments refuses. */
export function messageAttachment(file: MessageFile): CommentAttachment {
	const { name, alt } = decodeWireName(file.name);
	return { name, mimeType: imageMimeOf(name) ?? '', bytes: file.bytes, ...(alt === undefined ? {} : { alt }) };
}
