import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(readFileSync(join(packageDir, 'manifest.json'), 'utf8')) as {
	id?: string;
	version?: unknown;
	backendEntryPath?: unknown;
	extensionPoints: {
		kind: string;
		slot: string;
		path?: string;
		width?: number;
		height?: number;
		tab?: { group: string; label: string; order?: number };
		crumb?: { route: string; field: string };
		view:{ type: string; value: string };
	}[];
};

describe('manifest.json (source manifest of the app-core-cli layout)', () => {
	it('declares the id the module is registered under: app-core refuses a manifest without it ("Required" at path id)', () => {
		expect(manifest.id).toBe('task');
	});

	it('asks the shell for a dsl-ui that has the shared A/B dock API (useAbTest, useRegisterAbTests, useAbExperiments)', () => {
		const shared = (manifest as { dslLib?: { shared?: Record<string, string> } }).dslLib?.shared ?? {};
		expect(shared['@wadeck-app/dsl-ui']).toBe('>=2026.10.25-260-0');
	});

	it('holds neither version nor backendEntryPath: `app-core-cli package` stamps the first and fixes the second', () => {
		expect(manifest).not.toHaveProperty('version');
		expect(manifest).not.toHaveProperty('backendEntryPath');
	});

	it('references every view as ./src/dsl-views/<file> and each of them exists', () => {
		const paths = manifest.extensionPoints.map(point => point.view.value);
		expect(paths.length).toBeGreaterThan(0);
		for (const path of paths) {
			expect(path).toMatch(/^\.\/src\/dsl-views\/[\w.-]+\.ya?ml$/);
			expect(existsSync(join(packageDir, path))).toBe(true);
		}
	});

	it('contributes a dashboard widget, the nav pages (tasks, tree, projects, types) and the route-slot pages', () => {
		const summary = manifest.extensionPoints.map(p => `${p.kind}:${p.slot}:${p.path ?? ''}`);
		expect(summary).toEqual([
			'widget:dashboard:',
			'page:nav:/tasks',
			'page:nav:/tree',
			'page:nav:/projects',
			'page:nav:/types',
			'page:route:/tasks/new',
			'page:route:/tasks/delete',
			'page:route:/tasks/p/:project',
			'page:route:/tasks/p/:project/board',
			'page:route:/tasks/p/:project/:id',
			'page:route:/tasks/p/:project/new',
			'page:route:/tasks/p/:project/delete',
			'page:route:/tree/p/:project',
			'page:route:/types/p/:project',
			'widget:project:project-panels:',
			'widget:project:project-board:',
		]);
	});

	it('shares a view only between a global page and its per-project twin, and references every view file of src/dsl-views', () => {
		const byView = new Map<string, string[]>();
		for (const p of manifest.extensionPoints) {
			const name = p.view.value.replace('./src/dsl-views/', '');
			byView.set(name, [...(byView.get(name) ?? []), p.path ?? '']);
		}
		const shared = [...byView].filter(([, paths]) => paths.length > 1);
		expect(Object.fromEntries(shared)).toEqual({
			'tasks-page.yaml': ['/tasks', '/tasks/p/:project'],
			'tree-page.yaml': ['/tree', '/tree/p/:project'],
			'types-page.yaml': ['/types', '/types/p/:project'],
			'new-task-page.yaml': ['/tasks/new', '/tasks/p/:project/new'],
			'delete-page.yaml': ['/tasks/delete', '/tasks/p/:project/delete'],
		});
		expect([...byView.keys()].sort()).toEqual(
			readdirSync(join(packageDir, 'src/dsl-views'))
				.filter(name => name.endsWith('.yaml'))
				.sort()
		);
	});
});

describe('package layout (module-authoring.md)', () => {
	const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as {
		name: string;
		private: boolean;
		files: string[];
	};

	it('is the private @wadeck-app/app-module-task package publishing only dist-module', () => {
		expect(pkg.name).toBe('@wadeck-app/app-module-task');
		expect(pkg.private).toBe(true);
		expect(pkg.files).toEqual(['dist-module']);
	});

	it('git-ignores dist-module and .app-core-dev', () => {
		const lines = readFileSync(join(packageDir, '.gitignore'), 'utf8').split(/\r?\n/);
		expect(lines).toContain('dist-module');
		expect(lines).toContain('.app-core-dev');
	});
});

describe('dashboard widget (src/dsl-views/tasks-widget.yaml)', () => {
	const widget = readFileSync(join(packageDir, 'src/dsl-views/tasks-widget.yaml'), 'utf8');

	it('shows the skipped-projects warning only when /summary reports skipped projects (no silent undercount)', () => {
		expect(widget).toContain('$if: $sources.summary.skippedCount');
		// Short text: the badge of the narrow widget does not wrap, a long one is cut.
		expect(widget).toContain('$sources.summary.skippedText');
		expect(widget).toContain('$sources.summary.projectRows');
	});

	it('is the global view: open and total figures, then a table with one row per project linking to its tasks', () => {
		expect(widget).toContain('$sources.summary.open');
		expect(widget).toContain('$sources.summary.total');
		expect(widget).toContain('rows: $sources.summary.projectRows');
		expect(widget).toContain("navigateTo: '{href}'");
		for (const key of ['label', 'openText', 'totalText']) {
			expect(widget).toContain(`key: '${key}'`);
		}
	});

	// The dashboard is a grid of 100px cells (16px apart); a widget without width gets 2 cells and widens itself on overflow.
	it('declares its size on the dashboard grid: 3 cells wide (about 332px) for the table and the two figures', () => {
		const point = manifest.extensionPoints.find(p => p.kind === 'widget') as { width?: unknown; height?: unknown };
		expect(point.width).toBe(3);
		// Height is a minimum and grows by whole rows to fit: leaving it out lets the content decide.
		if (point.height !== undefined) {
			expect(
				Number.isInteger(point.height) && (point.height as number) >= 1 && (point.height as number) <= 12
			).toBe(true);
		}
	});

	it('only the dashboard widget declares a size (check rejects it elsewhere)', () => {
		for (const p of manifest.extensionPoints as { kind: string; width?: unknown; height?: unknown }[]) {
			if (p.kind !== 'widget') {
				expect(p, `${p.kind}`).not.toHaveProperty('width');
				expect(p, `${p.kind}`).not.toHaveProperty('height');
			}
		}
	});

	it('labels the two figures with one short word each, so they do not wrap in a 3-cell tile', () => {
		const tree = load(widget) as { items: { $type: string; items?: { $type: string; label?: string }[] }[] };
		const tiles = tree.items.flatMap(item => (item.items ?? []).filter(child => child.$type === 'StatTile'));
		expect(tiles.map(tile => tile.label)).toEqual(['Open', 'All']);
		for (const tile of tiles) expect((tile.label ?? '').length).toBeLessThanOrEqual(6);
	});

	// A HorizontalStack child keeps its own width (the tiles were 70px wide whatever the tile): `flex` makes each fill an equal share.
	it('the two figure tiles share the width of the tile (itemSizes flex for each child)', () => {
		const tree = load(widget) as { items: { $type: string; itemSizes?: string[]; items?: { $type: string }[] }[] };
		const stack = tree.items.find(item => item.$type === 'HorizontalStack');
		expect(stack?.items?.map(child => child.$type)).toEqual(['StatTile', 'StatTile']);
		expect(stack?.itemSizes).toEqual(['flex', 'flex']);
	});

	// A DataTable cell without nowrap/truncate is break-all (measured in the shell: "a-very-long-project-na|m..." at 3 cells): keep both.
	it('the project table never breaks a name mid-word: nowrap + truncate (ellipsis) and the full name in the title tooltip', () => {
		const tree = load(widget) as { items: { $type: string; columns?: Record<string, unknown>[] }[] };
		const table = tree.items.find(item => item.$type === 'DataTable');
		const project = table?.columns?.find(column => column.key === 'label');
		expect(project).toMatchObject({ nowrap: true, truncate: true, title: '{labelTitle}' });
	});

	// The shell caps a truncated cell at 320px, not at the tile, and a column width is only a minimum: the route cuts the label
	// (WIDGET_LABEL_MAX, allProjectsViews.test.ts) so the figure columns stay inside a 3-cell tile. The figure columns never wrap.
	it('the figure columns are nowrap and the project column has no fixed width (it is only a minimum in the shell)', () => {
		const tree = load(widget) as { items: { $type: string; columns?: Record<string, unknown>[] }[] };
		const table = tree.items.find(item => item.$type === 'DataTable');
		const [project, ...figures] = table?.columns ?? [];
		expect(project).not.toHaveProperty('width');
		expect(figures.map(column => column.key)).toEqual(['openText', 'totalText']);
		for (const column of figures) expect(column).toMatchObject({ nowrap: true });
	});

	it('shows the zero-project welcome as an info badge, never a danger badge, and no figures with it', () => {
		const welcome = widget.slice(widget.indexOf('$if: $sources.summary.noProjects')).split('\n').slice(0, 3);
		expect(welcome[1]).toContain('label: $sources.summary.noProjectsText');
		expect(welcome[2]).toContain('variant: info');
		// The figures and the project table both wait for a counted project.
		expect(widget.split('$if: $sources.summary.projectCount')).toHaveLength(3);
	});
});

describe('tasks page: global list without ?project (src/dsl-views/tasks-page.yaml)', () => {
	const page = readFileSync(join(packageDir, 'src/dsl-views/tasks-page.yaml'), 'utf8');

	it('shares the tasks source with the project page, fed by the route tasksQuery (project or global), with inlineErrors and reload', () => {
		const block = page.slice(page.indexOf('    tasks:'), page.indexOf('$type: PageContent'));
		expect(block).toContain(
			'url: /api/modules/task/tasks?project={project?}&showAll={showAll?}&parent={parent?}&id={id?}&allProjects={allProjects?}&blank={blank?}&inlineErrors=true'
		);
		expect(block).toContain('project: $source.projects.scope.project');
		expect(block).toContain('blank: $source.projects.scope.blank');
		expect(block).toContain('reload: $urlParam.reload');
	});

	// task:TaskList draws the Project column and links every row to its task (the route's `href`, project included).
	it('lists every project task with task:TaskList (scope all, no DataTable), the project list with scope project', () => {
		expect(page).not.toContain('DataTable');
		const global = page.slice(page.indexOf('- $type: task:TaskList'));
		expect(global).toMatch(
			/\$if: \$sources\.tasks\.scopeText\n\s+rows: \$sources\.tasks\.tasks\n(?:\s+#[^\n]*\n)*\s+projects: \$sources\.tasks\.projects\n\s+scope: all\n\s+storageKey: all\n/
		);
		const project = global.slice(global.indexOf('- $type: task:TaskList', 10));
		expect(project).toMatch(
			/\$if: \$sources\.tasks\.project\n\s+rows: \$sources\.tasks\.tasks\n\s+scope: project\n\s+storageKey: \$sources\.tasks\.project\.id\n/
		);
	});

	it('shows the skipped-projects warning and the error of the global list', () => {
		expect(page).toContain('label: $sources.tasks.warning');
		expect(page).toContain('label: $sources.tasks.errorText');
		expect(page).toContain('label: $sources.projects.unknownProjectText');
	});

	it('has a single show-closed button (both scopes answer showAllToggle)', () => {
		expect(page.match(/label: \$sources\.tasks\.showAllToggle\.label/g)).toHaveLength(1);
	});

	it('no longer asks for a project choice when several are registered', () => {
		expect(page).not.toContain('pick one');
		expect(page).not.toContain('$if: $sources.projects.needsSelection');
	});
});

describe('task detail page (src/dsl-views/task-page.yaml)', () => {
	const page = readFileSync(join(packageDir, 'src/dsl-views/task-page.yaml'), 'utf8');

	it('shows the route warnings (dangling parent, ...) only when there are some', () => {
		expect(page).toContain('$if: $sources.detail.warningText');
		expect(page).toContain('$sources.detail.warningText');
	});
});

/** The views as text: structure checks that catch what the renderer would only show as a blank page. */
const viewsDir = join(packageDir, 'src/dsl-views');
// A contribution to another module's slot is not a page: no welcome text, no project select; it declares its own `board` source and actions (nested page runner, see its own tests below).
const CONTRIBUTION_VIEWS = ['project-board-panel.yaml', 'project-board-settings.yaml'];
const viewNames = readdirSync(viewsDir).filter(name => name.endsWith('.yaml') && !CONTRIBUTION_VIEWS.includes(name));
const view = (name: string): string => readFileSync(join(viewsDir, name), 'utf8');
/** The source of the extension point `task:project-header` (app-core's endpoint, not a route of this module). */
const SLOT_URL = '/api/slots/task:project-header';

describe('views: conventions that keep pages rendering', () => {
	it.each(viewNames)(
		'%s: every FieldSelect sits behind an $if (its options.map crashes the whole page while the source loads)',
		name => {
			const lines = view(name).split('\n');
			lines.forEach((line, index) => {
				if (!/\$type: FieldSelect/.test(line)) return;
				// The select itself, or the Form containing it, must be guarded.
				const formIndex = lines
					.slice(0, index)
					.map(l => /\$type: Form\b/.test(l))
					.lastIndexOf(true);
				const selfGuarded = lines.slice(index, index + 3).some(l => l.includes('$if:'));
				const formGuarded =
					formIndex >= 0 && lines.slice(formIndex, formIndex + 3).some(l => l.includes('$if:'));
				expect(selfGuarded || formGuarded, `${name}:${index + 1}`).toBe(true);
			});
		}
	);

	it.each(viewNames)(
		'%s: uses items:, never children:, for containers (the renderer ignores children: silently)',
		name => {
			expect(view(name)).not.toMatch(/^\s*children:/m);
		}
	);

	it.each(viewNames)('%s: every onSubmit names an action declared in the same view', name => {
		const text = view(name);
		const used = [...text.matchAll(/onSubmit: \$ctx\.(\w+)/g)].map(m => m[1]!);
		for (const action of used) {
			expect(text, `${name}: action ${action}`).toMatch(new RegExp(`^    ${action}:`, 'm'));
		}
	});

	it.each(viewNames)(
		'%s: every source and action URL targets the task module; actions send the project already encoded',
		name => {
			const text = view(name);
			for (const [, url] of text.matchAll(/^\s+url: (?:(?:GET|POST|DELETE|PATCH|PUT) )?(\S+)/gm)) {
				// The extension point is served by app-core itself (the contributions of other modules), not by this module.
				if (url === SLOT_URL) continue;
				expect(url, name).toMatch(/^\/api\/modules\/task\//);
			}
			// The registry actions of the Projects page (add, edit, remove) act on no project: they carry none.
			for (const [, , url] of text.matchAll(/^ {8}url: (POST|DELETE) (\S+)/gm)) {
				if (url!.startsWith('/api/modules/task/projects')) continue;
				expect(url, name).toContain('?project={projectParam}');
			}
		}
	);
});

/** The sources fed by a query the project route leaves EMPTY for an unknown or unreadable project (the source is then skipped). */
function skippableQuerySources(text: string): string[] {
	return [...sourceBlocks(text)]
		.filter(([, block]) => /query: \$source\.projects\.selectedQuery\b/.test(block))
		.map(([name]) => name);
}

describe('views: no source is skipped for a project that cannot be used (stale data stays on screen otherwise)', () => {
	// The shell keeps the last answer of a source it skips. Reproduced in a real browser on the views of ad95014:
	// the Tasks page of an unknown project, "Tasks" in the menu (global list, 6 rows), browser Back to the unknown
	// project: the 6 rows stayed under the "not registered" badge. A source must ask for `blank=true` instead.
	const OLD_TASKS_PAGE_SOURCE = [
		'$sources:',
		'    tasks:',
		'        url: GET /api/modules/task/tasks?{query}&inlineErrors=true',
		'        params:',
		'            query: $source.projects.selectedQuery',
		'            reload: $urlParam.reload',
		'',
	].join('\n');

	it('the check itself catches the pattern that left stale rows on the old views', () => {
		expect(skippableQuerySources(OLD_TASKS_PAGE_SOURCE)).toEqual(['tasks']);
	});

	it.each(viewNames)(
		'%s: its project-scoped sources are fed by scopeQuery or projectQuery, never by a query that can be empty',
		name => {
			expect(skippableQuerySources(view(name)), name).toEqual([]);
		}
	);

	it('the task page reads every source through projectQuery (project, else blank=true)', () => {
		for (const [name, sources] of [['task-page.yaml', ['detail', 'links', 'activity', 'comments']]] as const) {
			const blocks = sourceBlocks(view(name));
			for (const source of sources) {
				expect(blocks.get(source), `${name}: ${source}`).toContain(
					'project: $source.projects.projectScope.project'
				);
				expect(blocks.get(source), `${name}: ${source}`).toContain(
					'blank: $source.projects.projectScope.blank'
				);
			}
		}
	});
});

// Narrow screens: a DataTable cell without nowrap/width/truncate breaks anywhere (`break-all`), so a short code such as
// a task id was cut into one character per line at 390px. The installed shell rebuilds YAML columns from key and label
// only (nowrap, width, mono... are dropped); a shell with dsl-ui >= 2026.10.20 honours them. Marking the columns that
// hold short codes costs nothing before and fixes the wrapping after the shell is upgraded.
describe('views: columns holding short codes never wrap (nowrap)', () => {
	const SHORT_CODE_KEYS = ['id', 'status', 'created', 'time', 'openCount', 'openText', 'totalText'];

	it.each(viewNames)('%s: every id/status/date/count column is nowrap', name => {
		const columns = [...view(name).matchAll(/\{ key: '(\w+)'[^}\n]*\}/g)];
		for (const [column, key] of columns) {
			if (!SHORT_CODE_KEYS.includes(key!)) continue;
			expect(column, `${name}: ${key}`).toContain('nowrap: true');
		}
	});
});

// dsl-ui >= 2026.10.19-122 (app-core-cli 2026.10.24-094 verified in a browser): `truncate` cuts a long cell with an ellipsis instead of
// wrapping it anywhere, `title` gives the full text as tooltip. The route already shortens `titleText`; the full `title` is in the row.
describe('views: the title columns truncate and keep the full title as tooltip', () => {
	it.each(viewNames)('%s: every titleText column has truncate and a title tooltip', name => {
		for (const [column] of view(name).matchAll(/\{ key: 'titleText'[^\n]*\}/g)) {
			expect(column, name).toContain('truncate: true');
			expect(column, name).toContain("title: '{title}'");
		}
	});
});

describe('task detail page: forms and links', () => {
	const page = view('task-page.yaml');

	it('wires status, type, labels, metadata, text, parent, links, sub-tasks and delete to their routes', () => {
		for (const route of [
			'POST /api/modules/task/tasks/{id}/status',
			'POST /api/modules/task/tasks/{id}/type',
			'POST /api/modules/task/tasks/{id}/labels',
			'DELETE /api/modules/task/tasks/{id}/label-keys/{labelKey}',
			'POST /api/modules/task/tasks/{id}/meta',
			'DELETE /api/modules/task/tasks/{id}/meta-keys/{keyKey}',
			'PATCH /api/modules/task/tasks/{id}?',
			'POST /api/modules/task/tasks?project=',
			'DELETE /api/modules/task/tasks?',
			'POST /api/modules/task/tasks/{id}/parent',
			'DELETE /api/modules/task/tasks/{id}/parent',
			'POST /api/modules/task/tasks/{id}/links',
			'DELETE /api/modules/task/tasks/{id}/links',
		]) {
			expect(page, route).toContain(route);
		}
	});

	it('shows what the queue did not receive after a status or link change', () => {
		expect(page).toContain('$ctx.statusResult.undeliveredText');
		expect(page).toContain('$ctx.linkResult.undeliveredText');
	});

	it('lists the links, the sub-tasks and the metadata (History is a tab of the manifest, not a link of the page)', () => {
		expect(page).toContain('/api/modules/task/tasks/{id}/links');
		expect(page).toContain('$sources.links.groupSections');
		expect(page).toContain('$sources.detail.checklistRows');
		expect(page).toContain('$sources.detail.metaEntries');
		expect(page).not.toContain('taskHrefs.history');
	});
});

describe('create page', () => {
	const page = view('new-task-page.yaml');

	it('posts to POST /tasks and shows the outcome, the warnings and the link to the new task', () => {
		expect(page).toContain('url: POST /api/modules/task/tasks?project={projectParam}');
		expect(page).toContain('$ctx.created.message');
		expect(page).toContain('$ctx.created.undeliveredText');
		expect(page).toContain('$ctx.created.href');
	});

	it('asks for the project only when several are registered', () => {
		expect(page).toContain('$if: $sources.projects.needsSelection');
	});

	// The last used project is the initial value of the select (forms.create.projectParam, from the route): a problem
	// with the remembered value is shown, not swallowed.
	it('shows why the last used project cannot be preselected, and when a created task could not be remembered', () => {
		expect(page).toMatch(
			/\$if: \$sources\.projects\.lastProjectProblem\n {6}label: \$sources\.projects\.lastProjectProblem\n {6}variant: warning/
		);
		expect(page).toMatch(
			/\$if: \$ctx\.created\.lastProjectWarning\n {6}label: \$ctx\.created\.lastProjectWarning\n {6}variant: warning/
		);
	});
});

// The tooltip of a disabled ButtonSave names the first empty `required` field; without one it says only "No changes to save".
describe('forms name the missing field on their disabled button', () => {
	const fieldsOf = (file: string): Array<Record<string, unknown>> => {
		const found: Array<Record<string, unknown>> = [];
		const walk = (node: unknown): void => {
			if (Array.isArray(node)) node.forEach(walk);
			else if (node !== null && typeof node === 'object') {
				const record = node as Record<string, unknown>;
				if (typeof record['bind'] === 'string') found.push(record);
				Object.values(record).forEach(walk);
			}
		};
		walk(load(view(file)));
		return found;
	};

	it('New task: an optional description under a required title, and the project when it is asked for', () => {
		const fields = fieldsOf('new-task-page.yaml');
		expect(fields.map(f => [f['$type'], f['bind'], f['required'] === true])).toEqual([
			['FieldSelect', 'projectParam', true],
			['FieldText', 'title', true],
			['FieldTextarea', 'description', false],
			['FieldSelect', 'parent', false],
		]);
	});

	it('Add type: the project (global page) and the type name are required', () => {
		const fields = fieldsOf('types-page.yaml');
		expect(fields.slice(0, 2).map(f => [f['bind'], f['required'] === true])).toEqual([
			['projectParam', true],
			['name', true],
		]);
	});
});

describe('delete page', () => {
	const page = view('delete-page.yaml');

	it('previews first and shows the confirm form only once a preview selected something', () => {
		expect(page).toContain('url: POST /api/modules/task/tasks/deletion-plans?project={projectParam}');
		expect(page).toContain('$if: $ctx.plan.canConfirm');
		expect(page).toContain('initialData: $ctx.plan.confirmRequest');
	});

	// ButtonSave is enabled only on a changed form, and a refused preview (200, inlineErrors) leaves the form "saved".
	it('Preview stays enabled after a refusal: it is a submit button, not a ButtonSave', () => {
		expect(page).toMatch(/- \$type: ButtonAction\n {12}label: Preview\n {12}variant: primary\n {12}type: submit/);
		expect(page).not.toContain('$type: ButtonSave');
	});

	it('shows the outcome of the delete', () => {
		expect(page).toContain('$ctx.plan.deletedText');
	});

	it('takes the ids of its address (?ids=): the source passes $urlParam.ids, so a link from a task does not make the user retype them', () => {
		expect(page).toMatch(
			/projects:\n {8}\$type: http\n {8}url: \/api\/modules\/task\/projects\n {8}response: ProjectsResponse\n {8}params:\n(?: {12}.*\n)* {12}ids: \$urlParam\.ids/
		);
	});
});

describe('list pages', () => {
	it('the tasks page links to the creation and deletion pages and offers the filters as links', () => {
		const page = view('tasks-page.yaml');
		expect(page).toContain('$sources.tasks.hrefs.newTask');
		expect(page).toContain('$sources.tasks.hrefs.deleteTasks');
		expect(page).toContain('$sources.tasks.showAllToggle.href');
		expect(page).toContain('$sources.tasks.clearParentHref');
		expect(page).toContain('parent: $urlParam.parent');
	});

	it('the tree page reads GET /tree with the same filters', () => {
		const page = view('tree-page.yaml');
		expect(page).toContain('url: /api/modules/task/tree');
		expect(page).toContain('showAll: $urlParam.showAll');
	});

	it('the projects page lists the projects with their open count and problem', () => {
		const page = view('projects-page.yaml');
		expect(page).toContain('url: /api/modules/task/projects');
		expect(page).toContain("key: 'openText'");
		expect(page).toContain("key: 'problemText'");
	});

	it('the types page adds and removes types through their routes', () => {
		const page = view('types-page.yaml');
		expect(page).toContain('POST /api/modules/task/types?project={projectParam}');
		expect(page).toContain('DELETE /api/modules/task/types/{name}?project={projectParam}');
	});

	it('the task page reads the activity and the comments of the task, and there is no history page any more', () => {
		const page = view('task-page.yaml');
		expect(page).toContain(
			'/api/modules/task/tasks/{id}/activity?project={project?}&blank={blank?}&filter=all&inlineErrors=true'
		);
		expect(page).toContain(
			'/api/modules/task/tasks/{id}/comments?project={project?}&blank={blank?}&inlineErrors=true'
		);
		expect(existsSync(join(packageDir, 'src/dsl-views/task-history-page.yaml'))).toBe(false);
	});
});

describe('tree page: global forest without ?project (src/dsl-views/tree-page.yaml)', () => {
	const page = view('tree-page.yaml');

	it('has one tree source for both scopes, fed by scopeQuery (an unknown project asks for the blank answer, so no stale rows stay)', () => {
		const block = sourceBlocks(page).get('tree')!;
		expect(block).toContain(
			'url: /api/modules/task/tree?project={project?}&showAll={showAll?}&parent={parent?}&id={id?}&allProjects={allProjects?}&blank={blank?}&inlineErrors=true'
		);
		expect(block).toContain('project: $source.projects.scope.project');
		expect(block).toContain('reload: $urlParam.reload');
	});

	it('no longer asks for a project choice, shows the scope and the skipped-projects warning', () => {
		expect(page).not.toContain('needsSelection');
		expect(page).not.toContain('pick one');
		expect(page).toContain('label: $sources.tree.scopeText');
		expect(page).toContain('label: $sources.tree.warning');
		expect(page).toContain('label: $sources.projects.unknownProjectText');
	});

	it('shows the project scope as one table with a row click, and the show-closed button once', () => {
		expect(page).toContain('rows: $sources.tree.rows');
		expect(page.match(/label: \$sources\.tree\.showAllToggle\.label/g)).toHaveLength(1);
		expect(page).toContain('$if: $sources.tree.project');
	});

	// The global forest is an accordion component fed with the `projects` the route built (treePage.test.ts holds the
	// invariants of the page); the old per-project Sections (groups) are gone.
	it('renders the global forest as the accordion over `projects`, not as the sections of the old design', () => {
		expect(page).toMatch(/\$type: task:ProjectAccordion\n\s+projects: \$sources\.tree\.projects\n/);
		expect(page).not.toContain('$sources.tree.groups');
		expect(page).not.toContain('AbTest');
	});
});

describe('types page: all projects side by side without ?project (src/dsl-views/types-page.yaml)', () => {
	const page = view('types-page.yaml');

	it('has one types source for both scopes, fed by scopeQuery', () => {
		const block = sourceBlocks(page).get('types')!;
		expect(block).toContain(
			'url: /api/modules/task/types?project={project?}&showAll={showAll?}&parent={parent?}&id={id?}&allProjects={allProjects?}&blank={blank?}&inlineErrors=true'
		);
		expect(block).toContain('project: $source.projects.scope.project');
	});

	// A button in a row also fires the click of the row (the shell does not stop it): a table that navigates on a row
	// click would leave the page the moment the button is pressed. The global table has the button, so no row click.
	it('lists the types with a Project column in the global scope and a Remove button on each removable row (no row click)', () => {
		const table = page.slice(page.indexOf('$if: $sources.types.scopeText\n      rows'));
		const globalTable = table.slice(0, table.indexOf('- $type: DataTable', 10));
		expect(globalTable).not.toContain('navigateTo');
		expect(globalTable).toContain('onAction: $ctx.onAction');
		expect(globalTable).toContain("key: 'projectName'");
		expect(globalTable).toContain("key: 'typeText'");
		expect(globalTable.indexOf("key: 'projectName'")).toBeLessThan(globalTable.indexOf("key: 'typeText'"));
		expect(globalTable).toContain('type: actions');
		expect(globalTable).toContain('action: pickRemove');
		expect(globalTable).toContain('condition: canRemove');
		expect(page).toContain('label: $sources.types.warning');
	});

	it('removes from the global table without a cascading select: the row button picks the row, a confirm names it and submits it', () => {
		// No URL: the shell only stores the clicked row under the resultKey, and the confirm form takes it as its data.
		expect(page).toMatch(/\n {4}pickRemove:\n {8}resultKey: typeResult\n/);
		expect(page).toContain('$if: $ctx.typeResult.confirmText');
		expect(page).toContain('label: $ctx.typeResult.confirmText');
		expect(page).toMatch(/onSubmit: \$ctx\.removeType\n {6}initialData: \$ctx\.typeResult\n/);
		// removeType publishes under the same key: its answer replaces the picked row, so the confirm goes away.
		expect(page).toMatch(
			/\n {4}removeType:\n {8}\$type: http\n {8}url: DELETE [^\n]*\n {8}resultKey: typeResult\n/
		);
	});

	it('adds to a project chosen in the form (no default); inside a project the type to remove is still chosen in a select', () => {
		expect(page).toMatch(
			/\$type: FieldSelect\n {12}\$if: \$sources\.types\.projectOptions\n {12}label: Project\n {12}bind: projectParam/
		);
		expect(page).toContain('options: $sources.types.projectOptions');
		expect(page).toContain('placeholder: Choose a project');
		expect(page).toMatch(/\$if: \$sources\.types\.restricted\n {6}onSubmit: \$ctx\.removeType/);
	});

	it('no longer asks for a project choice, and says which project it shows', () => {
		expect(page).not.toContain('needsSelection');
		expect(page).toContain('label: $sources.projects.unknownProjectText');
		expect(page).toContain('label: $sources.types.projectText');
	});
});

describe('new task and delete pages: an explicit project selector', () => {
	it('the new task page lists only readable projects (projectOptions), asks for the blank answer without a project', () => {
		const page = view('new-task-page.yaml');
		expect(sourceBlocks(page).get('tasks')).toContain('project: $source.projects.projectScope.project');
		expect(page).toContain('options: $sources.projects.projectOptions');
		expect(page).toContain('label: $sources.projects.selectedText');
	});

	it('the delete page names the project in the preview and at the confirm button, and stays per project', () => {
		const page = view('delete-page.yaml');
		expect(page).toContain('options: $sources.projects.projectOptions');
		expect(page).toContain('placeholder: Choose a project');
		expect(page).toContain('label: $ctx.plan.projectText');
		expect(page).toContain('label: $ctx.plan.confirmLabel');
		expect(page).not.toContain('allProjects=true');
		expect(page).toContain('label: $sources.projects.selectedText');
	});
});

describe('views: the project of a page comes from its address (the breadcrumb keeps path parameters, drops the query)', () => {
	// Verified in a real browser (app-core-cli 2026.10.22-075): a crumb links to the current address up to its page, with
	// path parameters substituted and the query dropped. `?project=` was lost by every crumb.
	// The Projects page manages the registry: it has no project.
	it.each(viewNames.filter(name => name !== 'projects-page.yaml'))(
		'%s: reads the project from $route.project, never from $urlParam.project',
		name => {
			const text = view(name);
			expect(text, name).not.toContain('$urlParam.project');
			for (const [source, block] of sourceBlocks(text)) {
				if (block.includes('/api/modules/task/projects')) {
					expect(block, `${name}: ${source}`).toContain('project: $route.project');
				}
			}
		}
	);

	// A bookmarked address of a project that was removed since must say so: the crumbs still read, the page may not be blank.
	it.each(['task-page.yaml', 'new-task-page.yaml', 'delete-page.yaml'])(
		'%s: says when the project of the address is not registered (a stale address is not a blank page)',
		name => {
			const text = view(name);
			expect(text, name).toMatch(
				/\$if: \$sources\.projects\.unknownProjectText\n\s+label: \$sources\.projects\.unknownProjectText\n\s+variant: danger/
			);
		}
	);

	it('every per-project page address starts with its section and the project segment', () => {
		const withProject = manifest.extensionPoints.filter(p => p.path?.includes(':project'));
		expect(withProject.length).toBeGreaterThan(0);
		for (const point of withProject) {
			expect(point.path, point.path).toMatch(/^\/(tasks|tree|types)\/p\/:project(\/|$)/);
			expect(point.path?.match(/:project/g), point.path).toHaveLength(1);
		}
		// The pages that need a project, other than the ones that choose it in a form, are all below a project segment.
		const withoutProject = manifest.extensionPoints.filter(p => p.kind === 'page' && !p.path?.includes(':project'));
		expect(withoutProject.map(p => p.path)).toEqual([
			'/tasks',
			'/tree',
			'/projects',
			'/types',
			'/tasks/new',
			'/tasks/delete',
		]);
	});
});

/**
 * The trail the shell builds for an address (navHelpers.ts breadcrumbFor/routeChain of app-core's frontend-shell, read
 * and confirmed in a browser): the module crumb, the menu page the address is below, then every page whose address is
 * the start of the current one, each linking to the current address up to it. A page ending with a parameter shows its
 * value; at one depth the page with the fewest parameters wins.
 */
function trailOf(pathname: string): Array<{ label: string; href?: string }> {
	const base = '/modules/task';
	const segmentsOf = (p: string): string[] => p.split('/').filter(Boolean);
	const url = segmentsOf(pathname.slice(base.length));
	const pages = manifest.extensionPoints.filter(p => p.kind === 'page') as unknown as Array<{
		slot: string;
		path: string;
		label: string;
	}>;
	const trail: Array<{ label: string; href?: string }> = [{ label: 'Task', href: `${base}${pages[0]!.path}` }];
	const menu = pages.find(p => p.slot === 'nav' && url[0] === p.path.slice(1) && url.length >= 1);
	if (menu !== undefined) trail.push({ label: menu.label, href: `${base}${menu.path}` });
	const best = new Map<number, { label: string; href: string; params: number }>();
	for (const page of pages) {
		const parts = segmentsOf(page.path);
		if (parts.length > url.length) continue;
		const matches = parts.every((part, i) => part.startsWith(':') || part === url[i]);
		if (!matches) continue;
		const last = parts[parts.length - 1]!;
		const label = last.startsWith(':') ? `${page.label} ${decodeURIComponent(url[parts.length - 1]!)}` : page.label;
		const params = parts.filter(part => part.startsWith(':')).length;
		const known = best.get(parts.length);
		if (known === undefined || params < known.params) {
			best.set(parts.length, { label, href: `${base}/${url.slice(0, parts.length).join('/')}`, params });
		}
	}
	for (const [, crumb] of [...best].sort((a, b) => a[0] - b[0])) {
		if (!trail.slice(1).some(c => c.href === crumb.href)) trail.push({ label: crumb.label, href: crumb.href });
	}
	delete trail[trail.length - 1]!.href;
	return trail;
}

describe('breadcrumb: every crumb of a per-project page keeps the project', () => {
	const slug = 'alpha~1a2b3c';
	const project = `/modules/task/tasks/p/${slug}`;

	it.each([
		['/modules/task/tasks/p/alpha~1a2b3c/abc', ['Task', 'Tasks', 'Project alpha~1a2b3c', 'Task abc']],
		['/modules/task/tasks/p/alpha~1a2b3c/new', ['Task', 'Tasks', 'Project alpha~1a2b3c', 'New task']],
		['/modules/task/tasks/p/alpha~1a2b3c/delete', ['Task', 'Tasks', 'Project alpha~1a2b3c', 'Delete tasks']],
		['/modules/task/tasks/p/alpha~1a2b3c', ['Task', 'Tasks', 'Project alpha~1a2b3c']],
		['/modules/task/tree/p/alpha~1a2b3c', ['Task', 'Tree', 'Project alpha~1a2b3c']],
		['/modules/task/types/p/alpha~1a2b3c', ['Task', 'Types', 'Project alpha~1a2b3c']],
		['/modules/task/tasks/new', ['Task', 'Tasks', 'New task']],
		['/modules/task/tasks/delete', ['Task', 'Tasks', 'Delete tasks']],
	])('%s reads %j', (pathname, labels) => {
		expect(trailOf(pathname).map(c => c.label)).toEqual(labels);
	});

	it('links the crumbs below the project to addresses that hold the project segment', () => {
		const trail = trailOf(`${project}/abc`);
		expect(trail.map(c => c.href)).toEqual(['/modules/task/tasks', '/modules/task/tasks', project, undefined]);
	});

	it('the only crumbs without the project lead to global pages that need none (the module and the section)', () => {
		for (const pathname of [
			`${project}/abc`,
			`${project}/new`,
			`${project}/delete`,
			`/modules/task/tree/p/${slug}`,
			`/modules/task/types/p/${slug}`,
		]) {
			const without = trailOf(pathname)
				.slice(0, -1)
				.filter(c => !c.href?.includes(slug));
			expect(
				without.map(c => c.label),
				pathname
			).toEqual([
				'Task',
				pathname.includes('/tree/') ? 'Tree' : pathname.includes('/types/') ? 'Types' : 'Tasks',
			]);
		}
	});

	// The shell shows the value of the address ("Project 3439d44b") unless the page declares where its name is read.
	it('every page ending with a parameter names it: the project by its name, the task by its key', () => {
		const pages = manifest.extensionPoints.filter(p => p.kind === 'page' && /\/:\w+$/.test(p.path ?? ''));
		const projectCrumb = { route: '/tasks/p/:project/name', field: 'name' };
		expect(Object.fromEntries(pages.map(p => [p.path, p.crumb]))).toEqual({
			'/tasks/p/:project': projectCrumb,
			'/tree/p/:project': projectCrumb,
			'/types/p/:project': projectCrumb,
			'/tasks/p/:project/:id': { route: '/tasks/p/:project/:id/key', field: 'taskKey' },
		});
	});

	it('the tasks page shows the error of its source once', () => {
		expect(view('tasks-page.yaml').match(/label: \$sources\.tasks\.errorText/g)).toHaveLength(1);
	});
});

/** The `$sources:` blocks of a view: name -> its lines. */
function sourceBlocks(text: string): Map<string, string> {
	const blocks = new Map<string, string>();
	const lines = text.split('\n');
	let inSources = false;
	let current: string | undefined;
	for (const line of lines) {
		if (/^\$sources:/.test(line)) {
			inSources = true;
			continue;
		}
		if (inSources && /^\S/.test(line)) break;
		const start = /^ {4}(\w+):\s*$/.exec(line);
		if (inSources && start) {
			current = start[1]!;
			blocks.set(current, '');
		} else if (inSources && current !== undefined) {
			blocks.set(current, `${blocks.get(current)}${line}\n`);
		}
	}
	return blocks;
}

describe('views: feedback and refresh conventions found by driving the pages in a real browser', () => {
	it.each(viewNames)(
		'%s: a source that waits for another one also names a $urlParam, else the shell does not reload it when the URL changes (filters, project choice did nothing until F5)',
		name => {
			for (const [source, block] of sourceBlocks(view(name))) {
				// A stream (`$type: sse`) answers to the change version, not to the URL of the page.
				if (!block.includes('$source.') || block.includes('$type: sse')) continue;
				expect(block, `${name}: source ${source}`).toMatch(/: \$urlParam\.\w+/);
			}
		}
	);

	it.each(viewNames)(
		'%s: every action opts in to inline errors, publishes its answer and shows errorText (a failed action is otherwise invisible)',
		name => {
			const text = view(name);
			const actions = text.match(/^\$actions:\n((?: {4}.*\n|\n)+)/m)?.[1];
			if (actions === undefined) return;
			// A comment above the first action is not an action.
			const blocks = actions
				.split(/^ {4}(?=\w+:\s*$)/m)
				.filter(block => block.replace(/^\s*#.*$/gm, '').trim() !== '');
			expect(blocks.length, name).toBeGreaterThan(0);
			for (const block of blocks) {
				const actionName = block.split(':')[0]!;
				// `pick*` is a row button: with no URL the shell only stores the clicked row under its resultKey (no request).
				const isRowPick = actionName.startsWith('pick') && !block.includes('url:');
				// A form that must keep what was typed lets a refusal FAIL the action (`formErrors`) and shows `$actionError`.
				const failsOnRefusal = block.includes('formErrors=true');
				// Page state: no request, it only reloads the sources (task:ReloadOnFailure).
				if (!block.includes('url:') && block.includes('reloadSources: true')) continue;
				if (failsOnRefusal) {
					expect(text, `${name}: ${actionName}`).toContain(`$ctx.$actionError.${actionName}`);
				} else if (!isRowPick) {
					expect(block, `${name}: ${actionName}`).toMatch(
						/url: (POST|PUT|DELETE|PATCH) \S+[?&]inlineErrors=true/
					);
				}
				const key = /resultKey: (\w+)/.exec(block)?.[1];
				expect(key, `${name}: ${actionName} needs a resultKey`).toBeDefined();
				if (!failsOnRefusal) expect(text, `${name}: ${actionName}`).toContain(`$ctx.${key}.errorText`);
			}
		}
	);

	it('a refused create fails the action, so the New task form keeps what was typed', () => {
		const text = view('new-task-page.yaml');
		expect(text).toContain('url: POST /api/modules/task/tasks?project={projectParam}&formErrors=true');
		expect(text).toContain('label: $ctx.$actionError.createTask');
	});

	it.each([
		['task-page.yaml', 'setAssignee', 'POST /api/modules/task/tasks/{id}/assignee?project={projectParam}'],
		['types-page.yaml', 'addType', 'POST /api/modules/task/types?project={projectParam}'],
	])('%s: a refused %s fails the action, so the form keeps what was typed', (name, action, url) => {
		const text = view(name);
		expect(text).toContain(`url: ${url}&formErrors=true`);
		expect(text).toContain(`label: $ctx.$actionError.${action}`);
	});

	it('the detail page asks for inline errors on the task it reads, and shows them', () => {
		const text = view('task-page.yaml');
		expect(text).toMatch(
			/url: \/api\/modules\/task\/tasks\/\{id\}\?project=\{project\?\}&blank=\{blank\?\}&inlineErrors=true/
		);
		expect(text).toContain('$sources.detail.errorText');
	});

	it.each(['tasks-page.yaml', 'tree-page.yaml', 'types-page.yaml', 'task-page.yaml'])(
		'%s: tells why the selected project cannot be read instead of staying blank',
		name => {
			expect(view(name)).toContain('$sources.projects.selectedProblem');
		}
	);

	it('the selects that remove an item start on a placeholder: choosing the only option must count as a change', () => {
		// The task page has no such select any more: labels are removed by the x of their chip.
		expect(view('task-page.yaml')).not.toContain('Label to remove');
		for (const [name, label] of [['types-page.yaml', 'Type to remove']] as const) {
			const lines = view(name).split('\n');
			const at = lines.findIndex(line => line.includes(`label: ${label}`));
			expect(at, `${name}: ${label}`).toBeGreaterThan(-1);
			expect(lines.slice(at, at + 8).join('\n'), `${name}: ${label}`).toContain('placeholder:');
		}
	});

	it('the detail page does not repeat the project (the crumb names it), and detaches a task whose parent is dangling', () => {
		const page = view('task-page.yaml');
		expect(page).not.toContain('$sources.detail.projectText');
		expect(page).toContain('$if: $sources.detail.canDetach');
	});

	it('the list pages show the project name apart from their header (a header with actions drops its subtitle)', () => {
		expect(view('tasks-page.yaml')).toContain('$sources.tasks.projectText');
		expect(view('tree-page.yaml')).toContain('$sources.tree.projectText');
	});

	// Columns, truncation, the Priority / Assignee columns (project list only) and the lease tooltip live in the component (TaskList.test.tsx).
	it('both lists are task:TaskList over the rows of the route, scope project and scope all, no DataTable', () => {
		const page = view('tasks-page.yaml');
		expect(page.match(/\$type: task:TaskList/g)).toHaveLength(2);
		expect(page).not.toContain('DataTable');
		expect(page.match(/scope: project/g)).toHaveLength(1);
		expect(page.match(/scope: all/g)).toHaveLength(1);
	});

	it('the delete page clears the preview and the confirm button once the delete ran (both answers share the plan state)', () => {
		const page = view('delete-page.yaml');
		expect(page).toMatch(/deleteTasks:\n {8}\$type: http\n {8}url: .*\n {8}resultKey: plan\b/);
		expect(page).toContain('$if: $ctx.plan.previewText');
		expect(page).toContain('$ctx.plan.deletedText');
	});
});

describe('views: a failing source blanks the whole page', () => {
	it.each(viewNames)(
		'%s: every source but projects asks for inline errors (one failure discards the answers of all the others)',
		name => {
			const text = view(name);
			for (const [source, block] of sourceBlocks(text)) {
				if (source === 'projects') continue;
				// app-core's slot endpoint answers 200 with the list of contributions; it has no error to inline.
				if (source === 'projectHeader') continue;
				// A stream answers no JSON to carry `errorText`; its failure is shown by the component.
				if (source === 'boardEvents' || source === 'changeEvents') continue;
				expect(block, `${name}: source ${source}`).toContain('inlineErrors=true');
			}
			// A `$queries` entry is read by a component (`useQuery`), which shows the failure itself: inline errors would turn it into an answer it cannot tell from data.
			const withoutQueries = text.replace(/^\$queries:\n(?:[ \t]+.*\n|\n)*/m, '');
			for (const [, url] of withoutQueries.matchAll(/^ {8}url: (?!POST |DELETE |PATCH |PUT )(\S+)/gm)) {
				// The projects source itself (it only lists the registry; the Projects page adds page=projects).
				if (/\/projects(\?page=projects)?$/.test(url!)) continue;
				if (url === SLOT_URL) continue;
				// The board stream (`$type: sse`) answers no JSON.
				if (url?.startsWith('/api/modules/task/board/events?') || url?.startsWith('/api/modules/task/events?')) continue;
				expect(url, name).toMatch(/inlineErrors=true$/);
			}
		}
	);

	it.each([
		['tasks-page.yaml', 'tasks'],
		['tree-page.yaml', 'tree'],
		['board-page.yaml', 'board'],
		['types-page.yaml', 'types'],
		['new-task-page.yaml', 'tasks'],
		['task-page.yaml', 'detail'],
		['tasks-widget.yaml', 'summary'],
	])('%s: shows the error of its %s source', (name, source) => {
		expect(view(name)).toContain(`$sources.${source}.errorText`);
	});
});

describe('views: the board follows the changes', () => {
	it.each(['board-page.yaml', 'project-board-panel.yaml', 'project-board-settings.yaml'])(
		'%s: declares the stream source and binds it to the component',
		name => {
			const declared = [
				'    boardEvents:',
				'        $type: sse',
				'        url: /api/modules/task/board/events?project={project}',
				'        params:',
				'            project: $route.project',
			].join('\n');
			expect(view(name).replaceAll('\r\n', '\n')).toContain(declared);
			expect(view(name)).toContain('events: $sources.boardEvents');
		}
	);
});

describe('views: the task, list and tree pages follow the changes', () => {
	it.each([
		['tasks-page.yaml', 'scope', ['tasks']],
		['tree-page.yaml', 'scope', ['tree']],
		['task-page.yaml', 'projectScope', ['detail', 'links', 'activity', 'comments']],
	])('%s: declares the stream and reloads its data sources when it moves', (name, scope, sources) => {
		const text = view(name).replaceAll('\r\n', '\n');
		expect(text).toContain(
			[
				'    changeEvents:',
				'        $type: sse',
				'        url: /api/modules/task/events?project={project}',
				'        params:',
				`            project: $source.projects.${scope}.project`,
			].join('\n')
		);
		const page = load(text) as { sections: Array<Record<string, unknown>> };
		// First node of the page: nothing above it can take it away, and it is never remounted by a reload.
		expect(page.sections[0]).toEqual({
			$type: 'task:LiveReload',
			projectParam: `$sources.projects.${scope}.project`,
			sources,
			events: '$sources.changeEvents',
			failure: '$sourceErrors.changeEvents',
			onRefresh: '$ctx.$refresh',
		});
		for (const source of sources) expect(text).toMatch(new RegExp(`^ {4}${source}:$`, 'm'));
	});
});

describe('views: a shell without the stream source says what to do', () => {
	it.each(['board-page.yaml', 'project-board-panel.yaml', 'project-board-settings.yaml'])(
		'%s: shows the error of its boardEvents source with the app-core update to run',
		name => {
			const text = view(name);
			expect(text).toContain('$if: $ctx.$sourceErrors.boardEvents');
			expect(text).toMatch(/label: .*2026\.12\.29-590 or later.*app-core-cli update.*restart/);
		}
	);
});

describe('views: nothing registered yet', () => {
	it.each(viewNames.filter(name => name !== 'tasks-widget.yaml'))(
		'%s: shows the welcome text (the route gives it) instead of a blank page or a dead form',
		name => {
			const text = view(name);
			expect(text, name).toContain('$sources.projects.noProjects');
			expect(text, name).toContain('label: $sources.projects.noProjectsText');
		}
	);

	it('the widget shows its figures only when a project was counted, the error alone otherwise', () => {
		const text = view('tasks-widget.yaml');
		expect(text).toContain('$if: $sources.summary.projectCount');
		expect(text).toContain('$sources.summary.errorText');
		expect(text).toContain('$if: $sources.summary.noProjects');
		expect(text).toContain('label: $sources.summary.noProjectsText');
	});
});

describe('projects page: a read-only list (src/dsl-views/projects-page.yaml)', () => {
	const page = view('projects-page.yaml');

	it('has no action, no form and no submit: projects are managed with the project CLI', () => {
		expect(page).not.toContain('$actions');
		for (const gone of [
			'$type: Form',
			'ButtonSave',
			'onSubmit',
			'onAction',
			'FieldText',
			'FieldSelect',
			'Switch',
		]) {
			expect(page, gone).not.toContain(gone);
		}
		expect(page).not.toMatch(/\bPOST \/api\/modules\/task\/projects/);
	});

	it('reads GET /projects only, as its single source, and says in its header that it is read only', () => {
		const blocks = sourceBlocks(page);
		expect([...blocks.keys()]).toEqual(['projects']);
		expect(blocks.get('projects')).toMatch(/url: \/api\/modules\/task\/projects$/m);
		expect(page).toContain('Read only');
		expect(page).toContain('project CLI');
	});

	it('shows the id, name, directory, open tasks and the problem of each row: no registry column', () => {
		expect(page).toContain('rows: $sources.projects.projectRows');
		for (const key of ['id', 'name', 'path', 'openText', 'problemText']) {
			expect(page, key).toContain(`key: '${key}'`);
		}
		expect(page).not.toContain('type: actions');
	});

	it('shows the welcome text of a registry with no project, the attention banner and the registry problem', () => {
		for (const field of ['noProjectsText', 'attentionText', 'registryProblem']) {
			expect(page, field).toContain(`label: $sources.projects.${field}`);
		}
	});

	// At 390 px the squeezed columns broke the directory and the problem character by character (rows of 190 to 930 px).
	it('keeps the table wide on a narrow screen: it scrolls sideways instead of squeezing its columns', () => {
		expect(page).toMatch(/\$type: DataTable\r?\n(\s+#.*\r?\n)*\s+minWidth: 64\r?\n/);
	});

	it('links the readable projects (the table has no row click)', () => {
		expect(page).toContain('items: $sources.projects.openLinks');
		expect(page).not.toContain('onRowClick');
		expect(page).not.toContain('navigateTo');
	});
});

/** The links of a view (BackLink and ButtonLink nodes): the `to:` and `label:` found right under each `$type`. */
function linkNodes(text: string): Array<{ type: string; to: string; label: string; line: number }> {
	const lines = text.split('\n');
	const found: Array<{ type: string; to: string; label: string; line: number }> = [];
	lines.forEach((line, index) => {
		const type = /\$type: (BackLink|ButtonLink)\b/.exec(line)?.[1];
		if (type === undefined) return;
		let to = '';
		let label = '';
		for (const next of lines.slice(index + 1, index + 8)) {
			if (/\$type:/.test(next)) break;
			to = /^\s*to: (.+)$/.exec(next)?.[1] ?? to;
			label = /^\s*label: (.+)$/.exec(next)?.[1] ?? label;
		}
		found.push({ type, to, label, line: index + 1 });
	});
	return found;
}

describe('views: no link whose purpose is going back (the breadcrumb carries the navigation context)', () => {
	// The trail of every page keeps the project (path segment), so a link to a parent or to the global scope is a second
	// way to do what a crumb does. A link stays only when it goes somewhere the trail cannot represent AND is a feature.
	const KEPT: Record<string, Array<{ label: string; to: string }>> = {
		'delete-page.yaml': [],
		'new-task-page.yaml': [{ label: 'Open the new task', to: '$ctx.created.href' }],
		// History is the Activity block of the page, Children is the checklist, Delete is the dialog of the "Actions" menu. The
		// one link left goes to the parent (a task has no ancestors in the crumb), from inside the Parent picker.
		'task-page.yaml': [{ label: 'Open parent', to: '$sources.detail.parentRow.href' }],
		'board-page.yaml': [],
		'tasks-page.yaml': [
			{ label: 'New task', to: '$sources.tasks.hrefs.newTask' },
			{ label: '$sources.tasks.showAllToggle.label', to: '$sources.tasks.showAllToggle.href' },
			{ label: 'Delete tasks', to: '$sources.tasks.hrefs.deleteTasks' },
			{ label: 'Clear the filter', to: '$sources.tasks.clearParentHref' },
		],
		'tree-page.yaml': [{ label: '$sources.tree.showAllToggle.label', to: '$sources.tree.showAllToggle.href' }],
		'types-page.yaml': [],
		// Favorites and priority are edited in the project module: a feature, not a way back.
		'projects-page.yaml': [{ label: 'Open the project module', to: '/modules/project/projects' }],
		'tasks-widget.yaml': [],
	};

	it('the allowlist names every view', () => {
		expect(Object.keys(KEPT).sort()).toEqual([...viewNames].sort());
	});

	it.each(viewNames)('%s: every link is a feature of the page, none leads back', name => {
		// The task page holds the links of every design variant: the same link in several variants counts once.
		const seen = new Set<string>();
		const links = linkNodes(view(name))
			.map(({ label, to }) => ({ label, to }))
			.filter(link => {
				const key = `${link.label}|${link.to}`;
				return name !== 'task-page.yaml' || !seen.has(key) ? (seen.add(key), true) : false;
			});
		expect(links).toEqual(KEPT[name]);
	});

	it.each(viewNames)('%s: no BackLink, no "Back to ...", no "All projects"/"All tasks"', name => {
		const text = view(name);
		expect(text, name).not.toMatch(/\$type: BackLink\b/);
		for (const link of linkNodes(text)) {
			expect(link.label, `${name}:${link.line}`).not.toMatch(/^(Back\b|All (projects|tasks)\b)/i);
		}
		for (const gone of ['allProjectsHref', 'globalHrefs', 'tasksHref', 'taskHrefs.detail', 'detail.hrefs.tasks']) {
			expect(text, `${name}: ${gone}`).not.toContain(gone);
		}
	});
});

// Tabs of a page (app-core-cli >= 2026.11.7-171, module-authoring.md "Tabs of a page"): the shell draws the pages of a group
// under the trail, on each of them. The pages of a group take the same :params (the shell links a tab by filling the params of
// the page shown) and there are at least two, else `check` and `package` fail.
describe('manifest: tabs of a page', () => {
	const pages = manifest.extensionPoints.filter(p => p.kind === 'page');
	const tabbed = pages.filter(p => p.tab !== undefined);
	const groups = [...new Set(tabbed.map(p => p.tab!.group))];
	const paramsOf = (path: string | undefined): string[] =>
		(path ?? '').split('/').filter(segment => segment.startsWith(':'));

	// The Activity block (All / Comments / History) lives in the task page: a "task" group with a History page would repeat it,
	// and a group needs at least two pages anyway.
	it('has exactly one group: project (Tasks, Board, Tree, Types); the task page and its removed History page are in none', () => {
		const summary = (group: string): Array<[string | undefined, string, number | undefined]> =>
			tabbed.filter(p => p.tab!.group === group).map(p => [p.path, p.tab!.label, p.tab!.order]);
		expect(groups.sort()).toEqual(['project']);
		expect(pages.find(p => p.path === '/tasks/p/:project/:id')!.tab).toBeUndefined();
		expect(pages.find(p => p.path === '/tasks/p/:project/:id/history')).toBeUndefined();
		expect(summary('project')).toEqual([
			['/tasks/p/:project', 'Tasks', 10],
			['/tasks/p/:project/board', 'Board', 15],
			['/tree/p/:project', 'Tree', 20],
			['/types/p/:project', 'Types', 30],
		]);
	});

	it.each(['project'])('group %s: at least two tabs, all with the same :params', group => {
		const members = tabbed.filter(p => p.tab!.group === group);
		expect(members.length, group).toBeGreaterThanOrEqual(2);
		for (const member of members) {
			expect(paramsOf(member.path), `${group}: ${member.path}`).toEqual(paramsOf(members[0]!.path));
		}
	});

	it('every tab has a short label (not the page label) and an order, unique in its group', () => {
		for (const group of groups) {
			const members = tabbed.filter(p => p.tab!.group === group);
			const orders = members.map(p => p.tab!.order);
			expect(
				orders.every(order => typeof order === 'number'),
				group
			).toBe(true);
			expect(new Set(orders).size, `${group}: orders are unique`).toBe(orders.length);
			for (const member of members) expect(member.tab!.label, member.path).toMatch(/^\S.{0,11}$/);
		}
	});

	it('the pages that act (new task, delete) and the global pages have no tab', () => {
		for (const path of ['/tasks/new', '/tasks/delete', '/tasks/p/:project/new', '/tasks/p/:project/delete']) {
			const page = pages.find(p => p.path === path);
			expect(page, path).toBeDefined();
			expect(page!.tab, `${path} must not be a tab`).toBeUndefined();
		}
		for (const page of pages.filter(p => !paramsOf(p.path).includes(':project'))) {
			expect(page.tab, `${page.path} is global`).toBeUndefined();
		}
	});

	it('no view repeats the tab strip: no History / Tasks / Tree / Children link in the task page headers', () => {
		const links = linkNodes(view('task-page.yaml')).map(link => link.to);
		for (const gone of [
			'$sources.detail.taskHrefs.history',
			'$sources.detail.taskHrefs.childrenList',
			'$sources.detail.hrefs.tree',
			'$sources.detail.hrefs.tasks',
		]) {
			expect(links, gone).not.toContain(gone);
		}
	});
});

describe('manifest: the labels the breadcrumb shows (app-core-cli >= 2026.10.19-063 names each crumb after the page label)', () => {
	it('gives every page a label (a page without one is named after its address)', () => {
		for (const point of manifest.extensionPoints.filter(p => p.kind === 'page')) {
			expect((point as { label?: string }).label, point.path).toMatch(/\S/);
		}
	});

	it('reads as one trail: Task > Tasks > Project <slug> > Task <id>, Task > Tasks > New task', () => {
		const labels = Object.fromEntries(
			manifest.extensionPoints.filter(p => p.kind === 'page').map(p => [p.path, (p as { label?: string }).label])
		);
		expect(labels).toMatchObject({
			'/tasks': 'Tasks',
			'/tasks/p/:project': 'Project',
			'/tasks/p/:project/:id': 'Task',
			'/tasks/p/:project/new': 'New task',
			'/tasks/p/:project/delete': 'Delete tasks',
			'/tasks/new': 'New task',
			'/tasks/delete': 'Delete tasks',
			'/tree/p/:project': 'Project',
			'/types/p/:project': 'Project',
		});
	});
});

// A mutating route that produces queue events answers `undeliveredText`: the page that fires it must show it where the
// user is looking (the answer is kept under the action's resultKey). A route that emits nothing is listed here, so a NEW
// mutating action fails this test until it either shows the text or is declared event-free on purpose. The text is a
// Notice, never a Badge: it wraps, where a Badge keeps one line and the replay command runs off the column.
describe('views: every mutating action that produces queue events shows what the queue did not receive', () => {
	const EVENT_FREE_URLS = [
		// The delete preview deletes nothing.
		'/api/modules/task/tasks/deletion-plans',
		// Project types and the project registry are not task changes.
		'/api/modules/task/types',
		'/api/modules/task/projects',
		// A config edit of the board (columns, cards): no queue event.
		'/api/modules/task/board/',
	];

	function actionsOf(text: string): Array<{ name: string; url: string; key: string }> {
		const section = /^\$actions:\n((?: {4}.*\n|\n)+)/m.exec(text)?.[1];
		if (section === undefined) return [];
		return section
			.split(/^ {4}(?=\w+:\s*$)/m)
			.filter(block => block.replace(/^\s*#.*$/gm, '').trim() !== '')
			.map(block => ({
				name: block.split(':')[0]!,
				url: /url: (?:POST|PUT|DELETE|PATCH) (\S+)/.exec(block)?.[1] ?? '',
				key: /resultKey: (\w+)/.exec(block)?.[1] ?? '',
			}))
			.filter(action => action.url !== '');
	}

	const mutating = viewNames.flatMap(name =>
		actionsOf(view(name))
			.filter(action => !EVENT_FREE_URLS.some(free => action.url.startsWith(free)))
			.map(action => ({ page: name, ...action }))
	);

	it('finds the mutating actions of the task, create and delete pages', () => {
		expect(mutating.map(action => `${action.page}:${action.name}`).sort()).toEqual([
			'board-page.yaml:moveCard',
			'delete-page.yaml:deleteTasks',
			'new-task-page.yaml:createTask',
			'task-page.yaml:addComment',
			'task-page.yaml:addLabel',
			'task-page.yaml:addLink',
			'task-page.yaml:createSubtask',
			'task-page.yaml:deleteTask',
			'task-page.yaml:detachChild',
			'task-page.yaml:editComment',
			'task-page.yaml:removeComment',
			'task-page.yaml:removeLabelChip',
			'task-page.yaml:removeLinkRow',
			'task-page.yaml:removeMetaKey',
			'task-page.yaml:removeParent',
			'task-page.yaml:setAssignee',
			'task-page.yaml:setChildStatus',
			'task-page.yaml:setMeta',
			'task-page.yaml:setParent',
			'task-page.yaml:setPriority',
			'task-page.yaml:setStatus',
			'task-page.yaml:setText',
			'task-page.yaml:setType',
		]);
	});

	it.each(mutating.map(action => [`${action.page}:${action.name}`, action] as const))(
		'%s: a warning badge is bound to its answer',
		(_label, action) => {
			const text = view(action.page);
			const bound = `$ctx.${action.key}.undeliveredText`.replace(/[$.]/g, String.raw`\$&`);
			expect(text, `${action.page}: ${action.name}`).toMatch(
				new RegExp(String.raw`- \$type: Notice\n\s+\$if: ${bound}\n\s+label: ${bound}\n\s+variant: warning`)
			);
		}
	);
});

describe('shared project registry: the views say when it cannot be read', () => {
	it('the Projects page shows registryProblem in a danger badge, and has no registry column', () => {
		const page = readFileSync(join(packageDir, 'src/dsl-views/projects-page.yaml'), 'utf8');
		expect(page).not.toContain("label: 'Registry'");
		expect(page).toMatch(
			/\$if: \$sources\.projects\.registryProblem\n\s+label: \$sources\.projects\.registryProblem\n\s+variant: danger/
		);
	});

	it('the dashboard widget shows the same problem in a danger badge', () => {
		const widget = readFileSync(join(packageDir, 'src/dsl-views/tasks-widget.yaml'), 'utf8');
		expect(widget).toMatch(
			/\$if: \$sources\.summary\.registryProblem\n\s+label: \$sources\.summary\.registryProblem\n\s+variant: danger/
		);
	});
});

// The extension point other modules contribute to: `expose.slots` of the manifest, an ExtensionSlot in every page of one project.
describe('extension point task:project-header', () => {
	const exposed = (manifest as unknown as { expose?: { slots?: Record<string, { accepts: string[] }> } }).expose;

	it('is exposed by the manifest, accepting link/button-like nodes only', () => {
		expect(exposed?.slots).toEqual({ 'project-header': { accepts: ['ButtonLink', 'IconButton', 'Badge'] } });
	});

	// The task page does NOT draw the slot: a "Project" link at the top is forbidden there (the breadcrumb carries the project).
	it('task-page.yaml does not embed the slot (no source, no ExtensionSlot of it, no mention)', () => {
		const text = view('task-page.yaml');
		expect(text).not.toContain('/api/slots/task:project-header');
		expect(text).not.toContain('$sources.projectHeader');
		expect(text).not.toMatch(/\$type: ExtensionSlot\n\s+\$if: \$sources\.projectHeader/);
	});

	// The pages whose address names the project ($route.project) and that keep the slot: the list and the tree.
	it.each(['tasks-page.yaml', 'tree-page.yaml', 'board-page.yaml'])(
		'%s embeds the slot once, from the app-core endpoint, only when the address names a project',
		name => {
			const text = view(name);
			expect(text.match(/\/api\/slots\/task:project-header/g)).toHaveLength(1);
			expect(
				text.match(
					/\$type: ExtensionSlot\n\s+\$if: \$sources\.projectHeader\n\s+items: \$sources\.projectHeader/g
				)
			).toHaveLength(1);
			expect(text).toMatch(
				/\$type: HorizontalStack\n\s+\$if: \$route\.project\n\s+wrap: true\n\s+gap: gap-2\n\s+items:\n\s+- \$type: ExtensionSlot/
			);
		}
	);

	it('is on the project-scoped list and tree pages only (not on the task detail page, nor the new/delete pages)', () => {
		const owners = manifest.extensionPoints
			.filter(p => p.path?.includes(':project') === true)
			.filter(p => view(p.view.value.replace('./src/dsl-views/', '')).includes('/api/slots/task:project-header'))
			.map(p => p.path);
		expect(owners).toEqual(['/tasks/p/:project', '/tasks/p/:project/board', '/tree/p/:project']);
	});
});

// The Kanban board: a page of the project group and a panel contributed to the project module (optional dependency).
describe('board: page and project-module contribution', () => {
	const m = manifest as unknown as {
		optionalRequires?: Record<string, string>;
		requires?: Record<string, string>;
		extensionPoints: Array<{ kind: string; slot: string; label?: string; path?: string; view: { value: string } }>;
	};

	it('lists the project module as an OPTIONAL requirement (the module loads without it), never a hard one', () => {
		expect(m.optionalRequires).toEqual({ project: '*' });
		expect(m.requires).toBeUndefined();
	});

	it('contributes one widget to project:project-panels, a view whose root is a Section (the type the slot accepts)', () => {
		const contributions = m.extensionPoints.filter(p => p.slot === 'project:project-panels');
		expect(contributions).toHaveLength(1);
		expect(contributions[0]).toMatchObject({
			kind: 'widget',
			view: { value: './src/dsl-views/project-board-panel.yaml' },
		});
		const root = load(readFileSync(join(viewsDir, 'project-board-panel.yaml'), 'utf8')) as {
			$type: string;
			title: string;
			items: Array<Record<string, unknown>>;
		};
		expect(root.$type).toBe('Section');
		expect(root.title).toBe('Board');
		// The notices of the view, then the one component.
		expect(root.items.filter(item => item['$type'] === 'task:KanbanBoard')).toHaveLength(1);
	});

	it('the contribution declares its own board source and actions (a nested page runner) and scopes them by the host $route.project', () => {
		const text = readFileSync(join(viewsDir, 'project-board-panel.yaml'), 'utf8');
		const root = load(text) as {
			$sources: Record<string, { $type: string; url: string; response: string; params: Record<string, string> }>;
			$actions: Record<string, { url: string; resultKey: string }>;
			items: Array<Record<string, string>>;
		};
		expect(Object.keys(root.$sources)).toEqual(['board', 'boardEvents']);
		expect(root.$sources['board']).toEqual({
			$type: 'http',
			response: 'BoardResponse',
			url: '/api/modules/task/tasks/board?project={project}&inlineErrors=true',
			params: { project: '$route.project' },
		});
		expect(Object.keys(root.$actions).sort()).toEqual([
			'moveCard',
			'resetBoardCards',
			'resetBoardLayout',
			'saveBoardCards',
			'saveBoardLayout',
		]);
		for (const action of Object.values(root.$actions)) {
			expect(action.url).toContain('?project={projectParam}&inlineErrors=true');
			expect(action.resultKey).toBe('boardResult');
		}
		const board = root.items.find(item => item['$type'] === 'task:KanbanBoard')!;
		expect(board).toMatchObject({
			$if: '$sources.board.columns',
			columns: '$sources.board.columns',
			config: '$sources.board.config',
			allStatuses: '$sources.board.allStatuses',
			version: '$sources.board.version',
			projectParam: '$route.project',
			moveAction: 'moveCard',
			onRefresh: '$ctx.$refresh',
			saveLayoutAction: 'saveBoardLayout',
			resetLayoutAction: 'resetBoardLayout',
			saveCardsAction: 'saveBoardCards',
			resetCardsAction: 'resetBoardCards',
		});
		// One layout only (D24): no defaultVariant.
		expect(board).not.toHaveProperty('defaultVariant');
		// The failure of a move and the events not delivered are shown by the view itself.
		expect(text).toContain('label: $ctx.boardResult.errorText');
		expect(text).toContain('label: $ctx.boardResult.undeliveredText');
		// It sees only its own entries: no host source.
		expect(text).not.toContain('$sources.projects');
	});

	it('contributes the board settings to project:project-board: a Section root with its own board source and saves, scoped by $route.project', () => {
		const contributions = m.extensionPoints.filter(p => p.slot === 'project:project-board');
		expect(contributions).toHaveLength(1);
		expect(contributions[0]).toMatchObject({
			kind: 'widget',
			label: 'Board',
			view: { value: './src/dsl-views/project-board-settings.yaml' },
		});
		const text = readFileSync(join(viewsDir, 'project-board-settings.yaml'), 'utf8');
		const root = load(text) as {
			$type: string;
			title: string;
			$if: string;
			$sources: Record<string, unknown>;
			$actions: Record<string, unknown>;
			items: Array<Record<string, string>>;
		};
		expect(root.$type).toBe('Section');
		expect(root.title).toBe('Board settings');
		expect(root.$if).toBe('$route.project');
		expect(Object.keys(root.$sources)).toEqual(['board', 'boardEvents']);
		expect(Object.keys(root.$actions).sort()).toEqual([
			'resetBoardCards',
			'resetBoardLayout',
			'saveBoardCards',
			'saveBoardLayout',
		]);
		const settings = root.items.find(item => item['$type'] === 'task:BoardSettings')!;
		expect(settings).toMatchObject({
			$if: '$sources.board.columns',
			columns: '$sources.board.columns',
			config: '$sources.board.config',
			allStatuses: '$sources.board.allStatuses',
			projectParam: '$route.project',
			onRefresh: '$ctx.$refresh',
			saveLayoutAction: 'saveBoardLayout',
			resetLayoutAction: 'resetBoardLayout',
			saveCardsAction: 'saveBoardCards',
			resetCardsAction: 'resetBoardCards',
		});
	});

	it('the board page binds the component to the board source and to the moveCard action (the status route)', () => {
		const page = readFileSync(join(viewsDir, 'board-page.yaml'), 'utf8');
		const tree = load(page) as {
			$sources: Record<string, { url: string; params: Record<string, string> }>;
			$actions: Record<string, { url: string; resultKey: string }>;
			sections: Array<Record<string, unknown>>;
		};
		expect(tree.$sources['board']!.url).toBe(
			'/api/modules/task/tasks/board?project={project?}&showAll={showAll?}&parent={parent?}&id={id?}&allProjects={allProjects?}&blank={blank?}&inlineErrors=true'
		);
		// Never an empty query: the project, else blank=true (see tasks-page.yaml).
		expect(tree.$sources['board']!.params['project']).toBe('$source.projects.projectScope.project');
		expect(tree.$actions['moveCard']).toEqual({
			$type: 'http',
			url: 'POST /api/modules/task/tasks/{cardId}/status?project={projectParam}&inlineErrors=true',
			resultKey: 'boardResult',
			reloadSources: true,
		});
		const component = tree.sections.find(section => section['$type'] === 'task:KanbanBoard')!;
		expect(component).toMatchObject({
			columns: '$sources.board.columns',
			version: '$sources.board.version',
			projectParam: '$sources.board.projectParam',
			moveAction: 'moveCard',
		});
		// One layout only (D24): the component has no defaultVariant prop any more.
		expect(component).not.toHaveProperty('defaultVariant');
		// The A/B rows of the board are in the shell's shared dock: the page passes no switcher prop.
		expect(component).not.toHaveProperty('variantSwitcher');
		// The component waits for data: with the blank answer there is no `columns`.
		expect(component['$if']).toBe('$sources.board.columns');
	});

	it('the board page shows a config/read error as a Notice, never a Badge pill', () => {
		const tree = load(readFileSync(join(viewsDir, 'board-page.yaml'), 'utf8')) as {
			sections: Array<Record<string, unknown>>;
		};
		for (const bound of [
			'$sources.board.errorText',
			'$sources.projects.selectedProblem',
			'$sources.projects.unknownProjectText',
		]) {
			const node = tree.sections.find(section => section['label'] === bound);
			expect(node, bound).toMatchObject({ $type: 'Notice', variant: 'danger' });
		}
	});

	it('the board page shows the failure of a move and the unread status warning as notices', () => {
		const page = readFileSync(join(viewsDir, 'board-page.yaml'), 'utf8');
		for (const bound of ['$ctx.boardResult.undeliveredText', '$sources.board.warning']) {
			expect(page).toContain(`label: ${bound}`);
		}
	});
});

describe('views: a reload of the task page does not take a half typed description away', () => {
	// A `$if` that flips when the data changes removes the editor, and the draft with it.
	it('one description editor, shown whether or not the task has a description', () => {
		const text = view('task-page.yaml');
		expect(text.match(/ariaLabel: Description/g)).toHaveLength(1);
		expect(text).toContain('value: $sources.detail.descriptionText');
		expect(text).not.toMatch(/\$if: \$sources\.detail\.(bodyAddsInfo|noBodyInfo)/);
	});
});
