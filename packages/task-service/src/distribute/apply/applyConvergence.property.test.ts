// Property test of the replicated applier (scenarios 1 and 2 of the distributed network): whatever the interleaving of create / claim /
// result / replay in the log, every node that applies the SAME log in the SAME order ends in the same state, exactly one claimer wins
// each task (the first in log order), and the others are refused. No clock, no sleep: the entry instant is data (`at`), and a seeded
// generator picks the log. A failure prints its seed; replay it with PROP_SEED=<n> (one seed, nothing looped).
import { createTestContext, type TestContext } from '../../testing/testHelpers.js';
import { APPLY_SCHEMA, ApplyError, applyCommand, derivedTaskId, type ApplyEntry, type ApplyInput } from './applyCommand.js';

// mulberry32: tiny, deterministic, same sequence on every platform.
function rng(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

interface LogEntry {
	entry: Omit<ApplyEntry, 'self'>;
	input: ApplyInput;
}

const NODES = ['yoga6', 'mac-m2', 'thinkcentre'] as const;
const WORKERS = ['mac-m2', 'thinkcentre', 'yoga6', 'alice', 'bob'] as const;

// A log of creates, claims (several claimants per task), results and replays (the same entry delivered again), proposed by any node.
function generateLog(seed: number): LogEntry[] {
	const next = rng(seed);
	const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
	const log: LogEntry[] = [];
	const created: string[] = [];
	const size = 6 + Math.floor(next() * 14);
	for (let i = 0; i < size; i++) {
		const at = new Date(Date.UTC(2026, 11, 27, 10, 0, i)).toISOString();
		const actor = pick(NODES);
		const entryId = `s${seed}-e${i}`;
		const roll = next();
		if (roll < 0.3 || created.length === 0) {
			created.push(derivedTaskId(entryId));
			log.push({ entry: { entryId, at, actor }, input: { op: 'new', schema: APPLY_SCHEMA, args: {}, body: { title: `task ${i}` } } });
		} else if (roll < 0.75) {
			const claimant = pick(WORKERS);
			// Sometimes a task that was never created: it must fail the same way everywhere.
			const task = next() < 0.1 ? 'zzzzzzzz' : pick(created);
			log.push({ entry: { entryId, at, actor }, input: { op: 'claim', schema: APPLY_SCHEMA, args: { task, claimant } } });
		} else if (roll < 0.9) {
			const worker = pick(WORKERS);
			log.push({
				entry: { entryId, at, actor },
				input: {
					op: 'result',
					schema: APPLY_SCHEMA,
					args: { task: pick(created), outcome: pick(['completed', 'failed']), worker },
					body: { comment: `done ${i}` },
				},
			});
		} else {
			// Replay: an earlier entry delivered again (a node that restarts and re-reads the log).
			log.push(pick(log));
		}
	}
	return log;
}

async function outcomeOf(node: TestContext, self: string, item: LogEntry): Promise<string> {
	try {
		const applied = await applyCommand(node.ctx, { ...item.entry, self }, item.input);
		return applied.alreadyApplied ? 'already' : 'applied';
	} catch (error) {
		if (error instanceof ApplyError) return `${error.outcome}: ${error.message}`;
		throw error;
	}
}

async function snapshot(node: TestContext): Promise<unknown[]> {
	const tasks = await node.ctx.store.list();
	const full = await Promise.all(tasks.map(task => node.ctx.store.get(task.id)));
	return full
		.map(task => ({
			id: task.id,
			title: task.title,
			assignee: task.assignee ?? null,
			claimedAt: task.claimedAt ?? null,
			comments: (task.comments ?? []).map(comment => `${comment.author}: ${comment.text}`),
		}))
		.sort((a, b) => a.id.localeCompare(b.id));
}

const SEEDS = process.env['PROP_SEED'] === undefined ? Array.from({ length: 12 }, (_, i) => 1000 + i) : [Number(process.env['PROP_SEED'])];

describe('replicated applier: convergence over generated logs', () => {
	it.each(SEEDS)('seed %i: same log order, same state and same outcomes on every node; one winner per task', async seed => {
		const log = generateLog(seed);
		const nodes = NODES.map(() => createTestContext());
		try {
			const outcomes: string[][] = [];
			for (const [index, node] of nodes.entries()) {
				const results: string[] = [];
				for (const item of log) results.push(await outcomeOf(node, NODES[index]!, item));
				outcomes.push(results);
			}
			const states = await Promise.all(nodes.map(snapshot));
			const context = `failing seed ${seed} (replay: PROP_SEED=${seed})`;

			// Same log, same order: the same answer for every entry and the same final state on every node.
			for (let i = 1; i < nodes.length; i++) {
				expect(outcomes[i], context).toEqual(outcomes[0]);
				expect(states[i], context).toEqual(states[0]);
			}

			// The same task set: exactly the creates of the log (a replay creates nothing).
			const created = new Set(log.filter(item => item.input.op === 'new').map(item => derivedTaskId(item.entry.entryId)));
			expect((states[0] as { id: string }[]).map(task => task.id).sort(), context).toEqual([...created].sort());

			// Exactly one claimer per task: the first claim of the log on an existing task; any later claim by another name was refused.
			const firstClaim = new Map<string, string>();
			for (const [position, item] of log.entries()) {
				if (item.input.op !== 'claim') continue;
				const task = String(item.input.args['task']);
				const claimant = String(item.input.args['claimant']);
				if (!created.has(task)) continue;
				const winner = firstClaim.get(task);
				if (winner === undefined) firstClaim.set(task, claimant);
				else if (winner !== claimant) expect(outcomes[0]![position], context).toMatch(/^refused/);
			}
			for (const task of states[0] as { id: string; assignee: string | null }[]) {
				expect(task.assignee, context).toBe(firstClaim.get(task.id) ?? null);
			}
		} finally {
			for (const node of nodes) node.cleanup();
		}
		// No time in the logic under test; the bound only covers real file writes of three local projects on a slow disk.
	}, 60_000);
});
