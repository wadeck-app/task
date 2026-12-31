import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { TaskStore } from './TaskStore';
import type { TaskRecord } from './TaskStore';
import { TaskNotFoundError } from '../errors';

// Project numbers (the n of KEY-n): a numbered project gives the next number at creation, numbers are never reused, and
// numberTasks starts the numbering of the tasks that exist, in creation order.
describe('TaskStore numbering', () => {
	let rootDir: string;
	let tasksDir: string;
	let store: TaskStore;

	beforeEach(() => {
		rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-store-'));
		tasksDir = path.join(rootDir, 'tasks');
		fs.mkdirSync(tasksDir, { recursive: true });
		store = new TaskStore(tasksDir);
	});

	afterEach(() => {
		fs.rmSync(rootDir, { recursive: true, force: true });
	});

	const onDisk = (id: string): TaskRecord =>
		JSON.parse(fs.readFileSync(path.join(tasksDir, `${id}.json`), 'utf8')) as TaskRecord;
	const indexOnDisk = (): { nextNumber?: number; tasks: Array<{ id: string; number?: number }> } =>
		JSON.parse(fs.readFileSync(path.join(rootDir, 'task-index.json'), 'utf8')) as {
			nextNumber?: number;
			tasks: Array<{ id: string; number?: number }>;
		};

	it('a project that is not numbered creates tasks without number and writes no counter', () => {
		const task = store.create('first', 'backlog');

		expect(task.number).toBeUndefined();
		expect(onDisk(task.id).number).toBeUndefined();
		expect(indexOnDisk().nextNumber).toBeUndefined();
	});

	it('numberTasks numbers the existing tasks in creation order and starts the counter after the last', () => {
		const late = store.create('late', 'backlog', undefined, undefined, '2026-03-01T00:00:00.000Z');
		const early = store.create('early', 'backlog', undefined, undefined, '2026-01-01T00:00:00.000Z');
		const middle = store.create('middle', 'backlog', undefined, undefined, '2026-02-01T00:00:00.000Z');

		expect(store.numberTasks()).toBe(3);

		expect(onDisk(early.id).number).toBe(1);
		expect(onDisk(middle.id).number).toBe(2);
		expect(onDisk(late.id).number).toBe(3);
		expect(indexOnDisk().nextNumber).toBe(4);
		expect(indexOnDisk().tasks.find(t => t.id === middle.id)?.number).toBe(2);
	});

	it('ensureNumbered numbers an unnumbered project once and then writes nothing', () => {
		store.create('a', 'backlog');

		expect(store.ensureNumbered()).toBe(1);
		const written = fs.statSync(path.join(rootDir, 'task-index.json')).mtimeMs;
		expect(store.ensureNumbered()).toBe(0);
		expect(fs.statSync(path.join(rootDir, 'task-index.json')).mtimeMs).toBe(written);
		expect(indexOnDisk().nextNumber).toBe(2);
	});

	it('numberTasks twice numbers nothing the second time', () => {
		store.create('a', 'backlog');
		store.numberTasks();

		expect(store.numberTasks()).toBe(0);
		expect(indexOnDisk().nextNumber).toBe(2);
	});

	it('a task created after the numbering gets the next number in the same write', () => {
		store.create('a', 'backlog');
		store.numberTasks();

		const created = store.create('b', 'backlog');

		expect(created.number).toBe(2);
		expect(onDisk(created.id).number).toBe(2);
		expect(indexOnDisk().nextNumber).toBe(3);
	});

	it('a deleted number is never given again', () => {
		store.create('a', 'backlog');
		store.numberTasks();
		const second = store.create('b', 'backlog');
		store.deleteTask(second.id);

		const third = store.create('c', 'backlog');

		expect(third.number).toBe(3);
	});

	it('findByNumber answers the task, and names the number when there is none', () => {
		const task = store.create('a', 'backlog');
		store.numberTasks();

		expect(store.findByNumber(1).id).toBe(task.id);
		expect(() => store.findByNumber(9)).toThrow(TaskNotFoundError);
	});

	it('a status change keeps the number in the file and in the index', () => {
		const task = store.create('a', 'backlog');
		store.numberTasks();

		store.updateStatus(task.id, 'in-progress');

		expect(onDisk(task.id).number).toBe(1);
		expect(indexOnDisk().tasks[0]?.number).toBe(1);
	});

	it('an interrupted numbering (file numbered, index entry not) is completed by the next run', () => {
		const a = store.create('a', 'backlog', undefined, undefined, '2026-01-01T00:00:00.000Z');
		const b = store.create('b', 'backlog', undefined, undefined, '2026-01-02T00:00:00.000Z');
		const file = path.join(tasksDir, `${a.id}.json`);
		fs.writeFileSync(file, JSON.stringify({ ...onDisk(a.id), number: 1 }, null, 2), 'utf8');

		expect(store.numberTasks()).toBe(1);

		expect(onDisk(a.id).number).toBe(1);
		expect(onDisk(b.id).number).toBe(2);
		expect(indexOnDisk().nextNumber).toBe(3);
	});
});
