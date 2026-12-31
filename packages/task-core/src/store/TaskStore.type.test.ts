import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { TaskStore } from './TaskStore';

// `type` on the index entry: the board's `type` sort reads the index only (one read, no task file), so the index mirrors it like
// `statusSince` and `updatedAt`. An index written before that has no way to tell "no type" from "not mirrored yet": it carries a
// marker once every entry was given its type from its task file (`backfillType`), and a new index carries it from the start.

describe('TaskStore type in the index', () => {
	let rootDir: string;
	let tasksDir: string;
	let store: TaskStore;
	const indexFile = (): string => path.join(rootDir, 'task-index.json');
	const readIndex = (): { tasks: Array<{ id: string; type?: string }>; typesMirrored?: boolean } =>
		JSON.parse(fs.readFileSync(indexFile(), 'utf8')) as ReturnType<typeof readIndex>;

	beforeEach(() => {
		rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-store-type-'));
		tasksDir = path.join(rootDir, 'tasks');
		fs.mkdirSync(tasksDir, { recursive: true });
		store = new TaskStore(tasksDir);
	});
	afterEach(() => {
		fs.rmSync(rootDir, { recursive: true, force: true });
	});

	it('a new task has no type in the index, setType gives it, clearType takes it away', () => {
		const record = store.create('typed', 'backlog');
		expect(store.list()[0]!.type).toBeUndefined();

		store.setType(record.id, 'bug');
		expect(store.list()[0]!.type).toBe('bug');

		store.setType(record.id, 'feature');
		expect(store.list()[0]!.type).toBe('feature');

		store.clearType(record.id);
		expect(store.list()[0]!.type).toBeUndefined();
		expect('type' in store.list()[0]!).toBe(false);
	});

	it('a new index is marked as mirrored from its first write: nothing to backfill', () => {
		store.create('first', 'backlog');

		expect(readIndex().typesMirrored).toBe(true);
		expect(store.needsTypeBackfill()).toBe(false);
		expect(store.backfillType()).toBe(0);
	});

	it('a legacy index (no marker) is filled from the task files once, then marked', () => {
		const typed = store.create('typed', 'backlog');
		const plain = store.create('plain', 'backlog');
		store.setType(typed.id, 'bug');
		// Rewrite the index as an older version left it: no `type` on any entry, no marker.
		const legacy = readIndex();
		for (const entry of legacy.tasks) delete entry.type;
		delete legacy.typesMirrored;
		fs.writeFileSync(indexFile(), JSON.stringify(legacy, null, 2));
		expect(store.needsTypeBackfill()).toBe(true);
		expect(store.list().find(t => t.id === typed.id)!.type).toBeUndefined();

		expect(store.backfillType()).toBe(1);

		expect(store.list().find(t => t.id === typed.id)!.type).toBe('bug');
		expect(store.list().find(t => t.id === plain.id)!.type).toBeUndefined();
		expect(readIndex().typesMirrored).toBe(true);
		expect(store.needsTypeBackfill()).toBe(false);
		// the second call changes nothing
		const before = fs.readFileSync(indexFile(), 'utf8');
		expect(store.backfillType()).toBe(0);
		expect(fs.readFileSync(indexFile(), 'utf8')).toBe(before);
	});

	it('an unreadable task file keeps its entry without a type and the index UNMARKED, the others are still filled; once repaired a new store mirrors it', () => {
		const a = store.create('a', 'backlog');
		const b = store.create('b', 'backlog');
		store.setType(a.id, 'bug');
		store.setType(b.id, 'task');
		const legacy = readIndex();
		for (const entry of legacy.tasks) delete entry.type;
		delete legacy.typesMirrored;
		fs.writeFileSync(indexFile(), JSON.stringify(legacy, null, 2));
		const brokenFile = path.join(tasksDir, `${a.id}.json`);
		const good = fs.readFileSync(brokenFile, 'utf8');
		fs.writeFileSync(brokenFile, '{ not json');

		expect(store.backfillType()).toBe(1);

		expect(store.list().find(t => t.id === a.id)!.type).toBeUndefined();
		expect(store.list().find(t => t.id === b.id)!.type).toBe('task');
		// not marked: marking it would make the repaired task "no type" for good
		expect(store.needsTypeBackfill()).toBe(true);
		expect(readIndex().typesMirrored).toBeUndefined();

		fs.writeFileSync(brokenFile, good);
		const next = new TaskStore(tasksDir);
		next.backfillType();
		expect(next.list().find(t => t.id === a.id)!.type).toBe('bug');
		expect(next.needsTypeBackfill()).toBe(false);
	});
});
