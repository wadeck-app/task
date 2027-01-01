import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { LocalFileBackend } from '../backend/LocalFileBackend';
import { TaskStore } from './TaskStore';

// `labels` on the index entry: `task list` shows and filters them without reading a task file. An index written before that is
// marked once every entry was given its labels from its task file (`backfillLabels`); a new index carries the marker from the start.

interface RawIndex {
	tasks: Array<Record<string, unknown> & { id: string; labels?: string[] }>;
	labelsMirrored?: boolean;
}

describe('TaskStore labels in the index', () => {
	let rootDir: string;
	let tasksDir: string;
	let store: TaskStore;
	const indexFile = (): string => path.join(rootDir, 'task-index.json');
	const readIndex = (): RawIndex => JSON.parse(fs.readFileSync(indexFile(), 'utf8')) as RawIndex;
	const makeLegacy = (): void => {
		const index = readIndex();
		for (const entry of index.tasks) delete entry.labels;
		delete index.labelsMirrored;
		fs.writeFileSync(indexFile(), JSON.stringify(index));
	};

	beforeEach(() => {
		// The prefix of the `type` mirror tests: already listed in scripts/testTemp.ts.
		rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-store-type-'));
		tasksDir = path.join(rootDir, 'tasks');
		fs.mkdirSync(tasksDir, { recursive: true });
		store = new TaskStore(tasksDir);
	});
	afterEach(() => {
		fs.rmSync(rootDir, { recursive: true, force: true });
	});

	it('addLabel and removeLabel keep the entry in step; the last removal takes the key away', () => {
		const { id } = store.create('a', 'backlog');
		store.addLabel(id, 'ui');
		store.addLabel(id, 'bug');
		expect(store.list()[0]!.labels).toEqual(['ui', 'bug']);

		store.removeLabel(id, 'ui');
		store.removeLabel(id, 'bug');
		expect('labels' in store.list()[0]!).toBe(false);
	});

	it('a new index is marked from its first write: nothing to backfill', () => {
		store.create('a', 'backlog');

		expect(readIndex().labelsMirrored).toBe(true);
		expect(store.needsLabelBackfill()).toBe(false);
	});

	it('an older index gets the labels of its task files once', () => {
		const { id } = store.create('a', 'backlog');
		store.addLabel(id, 'ui');
		makeLegacy();

		expect(store.needsLabelBackfill()).toBe(true);
		expect(store.backfillLabels()).toBe(1);
		expect(store.list()[0]!.labels).toEqual(['ui']);
		expect(readIndex().labelsMirrored).toBe(true);
	});

	it('an unreadable task file leaves the index unmarked, so a later process tries again', () => {
		const { id } = store.create('a', 'backlog');
		makeLegacy();
		fs.writeFileSync(path.join(tasksDir, `${id}.json`), 'not json');

		expect(store.backfillLabels()).toBe(0);
		expect(readIndex().labelsMirrored).toBeUndefined();
	});

	it.each(['list', 'getChildren', 'getForest'] as const)(
		'the first %s of a backend on an older index already answers the labels',
		async method => {
			const parent = store.create('parent', 'backlog');
			const child = store.create('child', 'backlog');
			store.setParent(child.id, parent.id);
			store.addLabel(child.id, 'ui');
			makeLegacy();
			const backend = new LocalFileBackend(new TaskStore(tasksDir));

			const rows =
				method === 'list'
					? await backend.list()
					: method === 'getChildren'
						? await backend.getChildren(parent.id)
						: await backend.getForest({ parentId: parent.id });

			expect(rows.find(row => row.id === child.id)?.labels).toEqual(['ui']);
		}
	);
});
