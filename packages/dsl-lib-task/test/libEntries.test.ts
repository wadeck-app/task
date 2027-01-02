// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTaskLibEntries } from '../src/index.js';
import { COMPONENT_DIRS, LIB_ENTRIES, SRC_DIR } from '../scripts/paths.js';

/*
 * The component names the module registers as "task:<name>". Frozen here on purpose: adding or dropping a component
 * changes every view's contract with the shell, so it must be a visible edit.
 */
// @formatter:off
const EXPECTED = [
	'ActionsFrame',
	'ActivityFeed',
	'BoardSettings',
	'BreadcrumbTrail',
	'Caption',
	'CommentComposer',
	'CommentThread',
	'ControlButton',
	'InlineText',
	'KanbanBoard',
	'LabelChips',
	'LabelCombobox',
	'LiveReload',
	'MetaEditor',
	'Panel',
	'ProgressSummary',
	'ProjectAccordion',
	'PropertyList',
	'PropertyPopover',
	'PropertyRow',
	'ReadNotices',
	'ReloadOnFailure',
	'SidebarActions',
	'StatusBadge',
	'StatusSelect',
	'TaskChecklist',
	'TaskList',
	'TaskPicker',
	'TaskRowList',
	'Timeline',
	'TitleText',
	'WidthFrame',
];
// @formatter:on

describe('createTaskLibEntries', () => {
	const entries = createTaskLibEntries({ routeBase: '/modules/task' });

	it('exports exactly the components the module ships', () => {
		expect(entries.map(e => e.name).sort()).toEqual(EXPECTED);
	});

	it('matches the components imported by the generated entries, so the list in index.ts cannot go stale', () => {
		const imported = [
			...fs.readFileSync(LIB_ENTRIES, 'utf8').matchAll(/from\s+'\.\.\/(?:components\/\w+\/forks|business)\/(\w+)\.js'/g),
		].map(m => m[1]);
		expect(entries.map(e => e.name).sort()).toEqual(imported.sort());
	});

	it('has a source file with a @registryCategory tag for every component, and no component file the entries miss', () => {
		const sources = [...COMPONENT_DIRS, path.join(SRC_DIR, 'business')].flatMap(dir =>
			fs
				.readdirSync(dir)
				.filter(f => /^[A-Z]\w+\.tsx$/.test(f) && !f.endsWith('.test.tsx'))
				.map(f => path.join(dir, f))
		);
		const tagged = sources.filter(f => fs.readFileSync(f, 'utf8').includes('@registryCategory'));
		expect(tagged.map(f => path.basename(f, '.tsx')).sort()).toEqual(EXPECTED);
		expect(sources, 'a component file without @registryCategory is not registered').toHaveLength(tagged.length);
	});

	it('declares the keys of each component, so a misspelt key in a view is reported', () => {
		for (const entry of entries) {
			expect(entry.knownKeys?.length, `${entry.name} has no knownKeys`).toBeGreaterThan(0);
		}
	});
});
