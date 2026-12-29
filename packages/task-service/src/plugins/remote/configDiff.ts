// What differs between the statuses, types and priorities of a project and of its peer. Nothing is enforced: it is only said.
import type { ProjectSettings } from '@wadeck-app/task-core';

const list = (values: readonly string[]): string => (values.length === 0 ? 'none' : values.join(', '));

/** `only here: a; only on the peer: b`, or undefined for the same set. */
function sets(here: readonly string[], peer: readonly string[]): string | undefined {
	const mine = here.filter(value => !peer.includes(value));
	const theirs = peer.filter(value => !here.includes(value));
	const parts = [
		...(mine.length === 0 ? [] : [`only here: ${mine.join(', ')}`]),
		...(theirs.length === 0 ? [] : [`only on the peer: ${theirs.join(', ')}`]),
	];
	return parts.length === 0 ? undefined : parts.join('; ');
}

const sides = (here: string, peer: string): string | undefined =>
	here === peer ? undefined : `here: ${here}; on the peer: ${peer}`;

export function configDifferences(here: ProjectSettings, peer: ProjectSettings): string | undefined {
	const names = (settings: ProjectSettings): string[] => settings.statuses.map(status => status.name);
	const common = names(here).filter(name => names(peer).includes(name));
	const terminal = (settings: ProjectSettings): string =>
		list(common.filter(name => settings.statuses.some(status => status.name === name && status.terminal)));
	const initial = (settings: ProjectSettings): string =>
		settings.statuses.find(status => status.default)?.name ?? 'none';
	const found = [
		['statuses', sets(names(here), names(peer))],
		['default status', sides(initial(here), initial(peer))],
		['terminal statuses', sides(terminal(here), terminal(peer))],
		['types', sets(here.types, peer.types)],
		['priorities', sides(list(here.priorities), list(peer.priorities))],
	].flatMap(([what, difference]) => (difference === undefined ? [] : [`${what} (${difference})`]));
	return found.length === 0 ? undefined : found.join('; ');
}
