import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { TaskStore } from './TaskStore';

const NOW = '2026-11-14T10:00:00.000Z';
const LATER = '2026-11-14T10:30:00.000Z';

// `assignee` is the person RESPONSIBLE for a task; `claimedBy` is the worker holding the lease. Neither write touches the other.
describe('TaskStore claimedBy and assignee', () => {
	let rootDir: string;
	let tasksDir: string;
	let store: TaskStore;

	const fileOf = (id: string) =>
		JSON.parse(fs.readFileSync(path.join(tasksDir, `${id}.json`), 'utf8')) as Record<string, unknown>;
	const indexFile = () => path.join(rootDir, 'task-index.json');
	const indexOf = (id: string) =>
		(JSON.parse(fs.readFileSync(indexFile(), 'utf8')) as { tasks: Array<Record<string, unknown>> }).tasks.find(
			t => t.id === id
		)!;
	const claim = (id: string, claimedBy = 'w1') => store.claim(id, { claimedBy, now: NOW, leaseUntil: LATER });

	beforeEach(() => {
		rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-store-claim-'));
		tasksDir = path.join(rootDir, 'tasks');
		fs.mkdirSync(tasksDir, { recursive: true });
		store = new TaskStore(tasksDir);
	});

	afterEach(() => {
		fs.rmSync(rootDir, { recursive: true, force: true });
	});

	it('claim and release leave the assignee as it is', () => {
		const { id } = store.create('t', 'backlog');
		store.setAssignee(id, 'alice');

		claim(id);
		expect(fileOf(id)).toMatchObject({ assignee: 'alice', claimedBy: 'w1', leaseUntil: LATER });
		expect(indexOf(id)).toMatchObject({ assignee: 'alice', claimedBy: 'w1' });

		expect(store.release(id).previousClaimedBy).toBe('w1');
		expect(fileOf(id)).toMatchObject({ assignee: 'alice' });
		for (const key of ['claimedBy', 'claimedAt', 'leaseUntil']) {
			expect(fileOf(id)).not.toHaveProperty(key);
			expect(indexOf(id)).not.toHaveProperty(key);
		}
	});

	it('a claim of a task with no assignee sets none', () => {
		const { id } = store.create('t', 'backlog');
		claim(id);
		expect(fileOf(id)).not.toHaveProperty('assignee');
	});

	it('set-assignee and unset-assignee leave the claim as it is', () => {
		const { id } = store.create('t', 'backlog');
		claim(id);
		store.setAssignee(id, 'alice');
		expect(fileOf(id)).toMatchObject({ claimedBy: 'w1', claimedAt: NOW, leaseUntil: LATER });
		store.clearAssignee(id);
		expect(fileOf(id)).toMatchObject({ claimedBy: 'w1', claimedAt: NOW, leaseUntil: LATER });
		expect(indexOf(id)).toMatchObject({ claimedBy: 'w1', leaseUntil: LATER });
	});

	describe('a record written before claimedBy existed', () => {
		// What an older build left: the holder of the claim in `assignee`, in the task file and in the index.
		const legacy = (): string => {
			const { id } = store.create('t', 'backlog');
			const file = path.join(tasksDir, `${id}.json`);
			fs.writeFileSync(
				file,
				JSON.stringify({ ...fileOf(id), assignee: 'w1', claimedAt: NOW, leaseUntil: LATER })
			);
			const index = JSON.parse(fs.readFileSync(indexFile(), 'utf8')) as { tasks: Array<Record<string, unknown>> };
			Object.assign(index.tasks[0]!, { assignee: 'w1', leaseUntil: LATER });
			fs.writeFileSync(indexFile(), JSON.stringify(index));
			return id;
		};

		it('reads as claimed by that name with no assignee, without writing', () => {
			const id = legacy();
			const bytes = fs.readFileSync(path.join(tasksDir, `${id}.json`), 'utf8');
			const record = store.get(id);
			expect(record.claimedBy).toBe('w1');
			expect(record.assignee).toBeUndefined();
			const [row] = store.list();
			expect(row!.claimedBy).toBe('w1');
			expect(row!.assignee).toBeUndefined();
			expect(fs.readFileSync(path.join(tasksDir, `${id}.json`), 'utf8')).toBe(bytes);
		});

		it('is stored in the new shape by the next write', () => {
			const id = legacy();
			store.setAssignee(id, 'alice');
			expect(fileOf(id)).toMatchObject({ assignee: 'alice', claimedBy: 'w1', claimedAt: NOW });
			expect(indexOf(id)).toMatchObject({ assignee: 'alice', claimedBy: 'w1' });
		});

		it('an assignee without a claim stays the responsible person', () => {
			const { id } = store.create('t', 'backlog');
			store.setAssignee(id, 'alice');
			expect(store.get(id)).toMatchObject({ assignee: 'alice' });
			expect(store.get(id).claimedBy).toBeUndefined();
		});
	});
});
