import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { planNumbering } from './numbering';
import { numberProjectTasks, planProjectNumbering } from './projectNumbering';
import { TaskStore } from './TaskStore';

describe('planNumbering (pure)', () => {
	it('numbers the tasks without number in creation order (createdAt, then id), from 1', () => {
		const rows = planNumbering(
			[
				{ id: 'c', title: 'late', createdAt: '2026-03-01T00:00:00.000Z' },
				{ id: 'b', title: 'tie b', createdAt: '2026-01-01T00:00:00.000Z' },
				{ id: 'a', title: 'tie a', createdAt: '2026-01-01T00:00:00.000Z' },
			],
			undefined
		);

		expect(rows.map(row => [row.number, row.id])).toEqual([
			[1, 'a'],
			[2, 'b'],
			[3, 'c'],
		]);
	});

	it('continues after the highest number held and after the counter, skips numbered tasks, never reuses', () => {
		const rows = planNumbering(
			[
				{ id: 'x', title: 'held', createdAt: '2026-01-01T00:00:00.000Z', number: 7 },
				{ id: 'y', title: 'new', createdAt: '2026-02-01T00:00:00.000Z' },
			],
			3
		);
		expect(rows.map(row => [row.number, row.id])).toEqual([[8, 'y']]);

		const counter = planNumbering([{ id: 'y', title: 'new', createdAt: '2026-02-01T00:00:00.000Z' }], 12);
		expect(counter.map(row => row.number)).toEqual([12]);
	});

	it('a fully numbered project has nothing to number', () => {
		expect(
			planNumbering([{ id: 'x', title: 'held', createdAt: '2026-01-01T00:00:00.000Z', number: 1 }], 2)
		).toEqual([]);
		expect(planNumbering([], undefined)).toEqual([]);
	});
});

describe('planProjectNumbering / numberProjectTasks on a local project', () => {
	let rootDir: string;
	let tasksDir: string;

	beforeEach(() => {
		rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-store-'));
		tasksDir = path.join(rootDir, 'tasks');
		fs.mkdirSync(tasksDir, { recursive: true });
	});

	afterEach(() => {
		fs.rmSync(rootDir, { recursive: true, force: true });
	});

	it('the plan is read only and is exactly what the run writes; a second run has nothing to number', () => {
		const store = new TaskStore(tasksDir);
		const late = store.create('late', 'backlog', undefined, undefined, '2026-03-01T00:00:00.000Z');
		const early = store.create('early', 'backlog', undefined, undefined, '2026-01-01T00:00:00.000Z');
		const indexFile = path.join(rootDir, 'task-index.json');
		const before = fs.readFileSync(indexFile, 'utf8');

		const plan = planProjectNumbering(tasksDir);

		expect(fs.readFileSync(indexFile, 'utf8')).toBe(before);
		expect(plan).toMatchObject({ alreadyNumbered: 0, total: 2 });
		expect(plan.rows.map(row => [row.number, row.id, row.title])).toEqual([
			[1, early.id, 'early'],
			[2, late.id, 'late'],
		]);

		expect(numberProjectTasks(tasksDir)).toBe(2);
		expect(store.get(early.id).number).toBe(1);
		expect(store.get(late.id).number).toBe(2);

		expect(planProjectNumbering(tasksDir)).toEqual({ rows: [], alreadyNumbered: 2, total: 2 });
		expect(numberProjectTasks(tasksDir)).toBe(0);
	});
});
