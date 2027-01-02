/** How metadata keys are grouped and named on screen. The stored keys never change. */

export interface MetaEntry {
	key: string;
	value: string;
}

const CAMEL_KEY = /^[a-z][a-zA-Z0-9]*$/;

/** The leading lowercase word of a camelCase key (`factoryRun` -> `factory`), else null. */
export function keyPrefix(key: string): string | null {
	return CAMEL_KEY.test(key) ? (/^[a-z][a-z0-9]*(?=[A-Z])/.exec(key)?.[0] ?? null) : null;
}

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export const prefixTitle = capitalize;

/**
 * The words of a camelCase key, without its group prefix: `factoryIntegrationCommit` under `factory` -> "Integration commit".
 * A key that is not camelCase is shown as it is.
 */
export function metaLabel(key: string, prefix: string | null): string {
	if (!CAMEL_KEY.test(key)) {
		return key;
	}
	const rest = prefix === null ? key : key.slice(prefix.length);
	const words = rest.match(/[A-Z]+(?![a-z0-9])|[A-Z]?[a-z0-9]+|[A-Z]+/g) ?? [];
	// An acronym keeps its capitals; other words are lower case after the first.
	const text = words.map(word => (/^[A-Z]{2,}$/.test(word) ? word : word.toLowerCase())).join(' ');
	return text === '' ? key : capitalize(text);
}

export interface MetaGroups<T> {
	/** Keys of no group, in order. */
	loose: T[];
	/** One per prefix shared by 2 keys or more, in the order of their first key. */
	groups: { prefix: string; entries: T[] }[];
}

export function groupMeta<T extends { key: string }>(entries: T[]): MetaGroups<T> {
	const byPrefix = new Map<string, T[]>();
	for (const entry of entries) {
		const prefix = keyPrefix(entry.key);
		if (prefix !== null) {
			byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), entry]);
		}
	}
	const groups = [...byPrefix]
		.filter(([, members]) => members.length > 1)
		.map(([prefix, members]) => ({ prefix, entries: members }));
	const grouped = new Set(groups.flatMap(g => g.entries));
	return { loose: entries.filter(e => !grouped.has(e)), groups };
}
