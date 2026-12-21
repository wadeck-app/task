import { describe, it, expect } from 'vitest';
import type { ProjectOverview } from '@wadeck-app/task-service';

import { projectRows, skippedDetails, skippedSummary, WIDGET_LABEL_MAX } from './allProjectsViews.js';

function project(name: string, extra: Partial<ProjectOverview> = {}): ProjectOverview {
	return {
		id: 'abcd1234',
		name,
		favorite: false,
		priority: 'normal',
		path: `/work/${name}`,
		exists: true,
		open: 2,
		total: 5,
		byStatus: [],
		error: null,
		...extra,
	};
}

describe('projectRows: the label of the narrow dashboard widget (3 cells, about 300px of table)', () => {
	it('keeps a readable name that fits as it is, with the name as tooltip', () => {
		const [row] = projectRows([project('platform-redesign-2026')]);
		expect(row).toMatchObject({ label: 'platform-redesign-2026', labelTitle: 'platform-redesign-2026' });
	});

	it('cuts a longer name with an ellipsis at the limit, the tooltip keeps the full name', () => {
		const name = 'customer-onboarding-and-billing-platform';
		const [row] = projectRows([project(name)]);
		expect(String(row?.['label']).length).toBe(WIDGET_LABEL_MAX);
		expect(row?.['label']).toBe(`${name.slice(0, WIDGET_LABEL_MAX - 3)}...`);
		expect(row?.['labelTitle']).toBe(name);
	});

	it('an unreadable project keeps its gist inside the limit (the name gives way), the tooltip names the full reason', () => {
		const error =
			"layer 'x/config.yml': key 'nonsense_key' is not declared. Fix the config.yml named in the message.";
		const [row] = projectRows([project('broken-config-project', { error, open: null, total: null })]);
		expect(String(row?.['label']).length).toBeLessThanOrEqual(WIDGET_LABEL_MAX);
		expect(row?.['label']).toMatch(/(\.\.\.)? \(invalid config\)$/);
		expect(row?.['labelTitle']).toBe(`broken-config-project: ${error}`);
		expect(row).toMatchObject({ openText: '-', totalText: '-', href: null, problem: error });
	});

	it('a short unreadable name is shown whole with its gist', () => {
		const [row] = projectRows([project('old', { error: 'x', exists: false, open: null, total: null })]);
		expect(row?.['label']).toBe('old (missing)');
	});
});

describe('skipped projects banner', () => {
	const long =
		'refused to run the command for this project (refused by peer: input-not-allowed: run machine admin allow peer --stdin json --stdin-max 64k -- "task serve -p <p:name> --stdio"). Each reason names its fix.';

	it('the summary is one short line: folder name and the first clause of the cause', () => {
		const summary = skippedSummary([{ path: 'C:\\Work\\_test-remote', error: long }], 'listed');
		expect(summary).toBe('1 project not listed: _test-remote (refused to run the command for this project).');
	});

	it('names two projects and counts the others', () => {
		const skipped = ['a', 'b', 'c', 'd'].map(name => ({ path: `/w/${name}`, error: 'missing' }));
		expect(skippedSummary(skipped, 'counted')).toBe('4 projects not counted: a (missing), b (missing) and 2 more.');
	});

	it('the details keep the path and the whole error, one block per project', () => {
		const details = skippedDetails([
			{ path: '/w/a', error: long },
			{ path: '/w/b', error: 'invalid config' },
		]);
		expect(details).toBe(`/w/a\n${long}\n\n/w/b\ninvalid config`);
	});

	it('drops a project id leading the message', () => {
		expect(skippedSummary([{ path: '/w/a', error: '51319efa-2b66-4b10-ba04-3052fb76be4a refused to run it (x)' }], 'listed')).toBe(
			'1 project not listed: a (refused to run it).'
		);
	});

	it('nothing is skipped: no summary, no details', () => {
		expect(skippedSummary([], 'listed')).toBeNull();
		expect(skippedDetails([])).toBeNull();
	});
});
