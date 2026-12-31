import { InvalidTaskTextError } from '../../errors.js';

/** Refuses a free text that is empty or only spaces, before anything is read or written. */
export function refuseBlank(what: 'type' | 'label' | 'metadata key', value: string): void {
	if (value.trim() === '') {
		throw new InvalidTaskTextError(
			`a ${what} cannot be blank`,
			`Give a ${what} with at least one character that is not a space.`
		);
	}
}
