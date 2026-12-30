import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'js-yaml';

// Every view that reads or writes through the module shows the `readNotices` of ALL its answers with one task:ReadNotices
// (one node, so a notice answered by several sources is shown once).
const viewsDir = join(import.meta.dirname, '../../dsl-views');
/** Views that show figures or the registry only, not tasks: the widget tile and the read-only projects list. */
const WITHOUT = ['tasks-widget.yaml', 'projects-page.yaml'];
const names = readdirSync(viewsDir).filter(name => name.endsWith('.yaml') && !WITHOUT.includes(name));

interface Entry {
	$type?: string;
	url?: string;
	resultKey?: string;
}
type View = { $sources?: Record<string, Entry>; $actions?: Record<string, Entry> };

function readNoticesNodes(node: unknown, found: unknown[][] = []): unknown[][] {
	if (Array.isArray(node)) for (const child of node) readNoticesNodes(child, found);
	else if (typeof node === 'object' && node !== null) {
		const record = node as Record<string, unknown>;
		if (record['$type'] === 'task:ReadNotices') found.push(record['answers'] as unknown[]);
		for (const child of Object.values(record)) readNoticesNodes(child, found);
	}
	return found;
}

describe('views: readNotices are shown', () => {
	it.each(names)('%s binds every answer of the module in one task:ReadNotices', name => {
		const view = load(readFileSync(join(viewsDir, name), 'utf8')) as View;
		const http = (entry: Entry): boolean => entry.$type === 'http' && entry.url!.includes('/api/modules/task/');
		const expected = [
			...Object.entries(view.$sources ?? {})
				.filter(([, source]) => http(source))
				.map(([key]) => `$sources.${key}`),
			...new Set(
				Object.values(view.$actions ?? {})
					.filter(http)
					.map(action => `$ctx.${action.resultKey}`)
			),
		];

		const nodes = readNoticesNodes(view);

		expect(nodes).toHaveLength(1);
		expect([...(nodes[0] as string[])].sort()).toEqual(expected.sort());
	});
});
