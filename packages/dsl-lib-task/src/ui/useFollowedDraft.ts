import { useEffect, useRef, useState } from 'react';

/**
 * For an editor whose stored value can change while it is open (the page reloads after a change made elsewhere): an untouched
 * draft follows the new value, a typed one is kept. Returns true when a typed draft now replaces a value its author never saw.
 */
export function useFollowedDraft(current: string, draft: string, setDraft: (next: string) => void, editing: boolean): boolean {
	const base = useRef(current);
	const [changed, setChanged] = useState(false);
	useEffect(() => {
		if (!editing) {
			base.current = current;
			setChanged(false);
			return;
		}
		if (current === base.current) {
			return;
		}
		const untouched = draft === base.current;
		base.current = current;
		if (untouched) {
			setDraft(current);
		} else {
			setChanged(current !== draft.trim());
		}
		// Only a new stored value (or the editor opening) matters: typing must not run this.
	}, [current, editing]);
	return changed;
}
