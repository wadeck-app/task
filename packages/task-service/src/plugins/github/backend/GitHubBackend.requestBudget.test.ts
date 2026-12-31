// Request budget of the common writes on the github storage, through the use cases (what `task <command>` runs), against the fake
// server that records every request. A command opens a fresh context (a CLI process), and the cache TTL is 0 (the worst case: every
// read revalidates). The budget is the number of requests each operation may cost; a change that adds one fails here, a change that
// removes one lowers the number (and the table printed below says by how much).
//
// What each request is for, and why the kept ones stay (see CLAUDE.md, "Storage: github"):
//  - the id is resolved with ONE read of the issue (`resolve`), never the whole record;
//  - the write re-reads the issue with a conditional GET before sending (the `expectedRevision` check, the parts it compares);
//  - the record returned is read again after the write (what GitHub holds; the counts and the timeline lag, a PATCH answer has no
//    timeline); a status label that is not known yet costs one probe (a label is created by the project, not by the write).
import * as fs from 'node:fs';
import * as path from 'node:path';

import { FakeGitHub } from '../fake/fakeGitHub.testkit.js';
import { addComment } from '../../../tasks/write/comments.js';
import { createTask } from '../../../tasks/write/createTask.js';
import { executeDelete, planDelete } from '../../../tasks/write/deleteTasks.js';
import { setParent } from '../../../tasks/relations/hierarchy.js';
import { linkTasks } from '../../../tasks/relations/links.js';
import { openResolvedProject } from '../../../context/openContext.js';
import { resolveProject } from '../../../projects/resolveProject.js';
import { setStatus } from '../../../tasks/write/setStatus.js';
import { setTaskText } from '../../../tasks/write/setTaskText.js';
import { listTasks } from '../../../tasks/read/listTasks.js';
import { setTaskAssignee } from '../../../tasks/assignment/taskAssignee.js';
import { claimTask, releaseTask } from '../../../tasks/assignment/taskClaim.js';
import { clearTaskPriority, setTaskPriority } from '../../../tasks/assignment/taskPriority.js';
import { ownConfigFile } from '../../../projects/storage.js';
import { addLabel } from '../../../tasks/write/taskFields.js';
import { createSharedRegistrySandbox } from '../../../testing/testHelpers.js';
import type { SharedRegistrySandbox } from '../../../testing/testHelpers.js';
import type { TaskServiceContext } from '../../../context/context.js';

const TOKEN_VARIABLE = 'TASK_BUDGET_GITHUB_TOKEN';

let sandbox: SharedRegistrySandbox;
let fake: FakeGitHub;
let projectDir: string;

beforeEach(async () => {
	fake = await FakeGitHub.start({ repo: 'acme/shop' });
	sandbox = createSharedRegistrySandbox();
	vi.stubEnv(TOKEN_VARIABLE, fake.token);
	projectDir = sandbox.dir('shop');
	await sandbox.register('shop', projectDir);
	const project = resolveProject({ cwd: projectDir, env: sandbox.env });
	fs.mkdirSync(path.dirname(ownConfigFile(project.storage)), { recursive: true });
	fs.writeFileSync(
		ownConfigFile(project.storage),
		`statuses:
    - backlog
    - in-progress
    - { name: done, terminal: true }
storage:
    type: github
    fidelity: degrade
    options:
        repo: acme/shop
        baseUrl: ${fake.baseUrl}
        tokenEnv: ${TOKEN_VARIABLE}
        cache: { ttlSeconds: 0 }
        timeoutSeconds: 3
        writeSpacingSeconds: 0
        priorityStorage: label
        statusMap:
            backlog: { state: open }
            in-progress: { state: open, label: 'status:in-progress' }
            done: { state: closed }
        fills:
            delete: { use: tombstone, fidelity: degrade }
`
	);
	// The labels the writes need exist already: the budget is the steady state, label creation is measured by its own tests.
	fake.addRepoLabel('status:in-progress');
	fake.addRepoLabel('task:deleted');
	fake.addRepoLabel('urgent');
	fake.addRepoLabel('priority:high');
});

afterEach(async () => {
	vi.unstubAllEnvs();
	sandbox.cleanup();
	await fake.stop();
});

/** A fresh context, like a new `task` process. */
function open(): TaskServiceContext {
	return openResolvedProject(resolveProject({ cwd: projectDir, env: sandbox.env }));
}

interface Measure {
	total: number;
	writes: number;
	lines: string[];
}

/** Runs `operation` on a fresh context and returns the requests it cost. */
async function measure(operation: (ctx: TaskServiceContext) => Promise<unknown>): Promise<Measure> {
	const ctx = open();
	fake.requests.splice(0);
	try {
		await operation(ctx);
	} finally {
		await ctx.dispose?.();
	}
	const lines = fake.requests.map(request => `${request.method} ${request.path.replace('/repos/acme/shop', '')}`);
	return { total: fake.requests.length, writes: fake.writes().length, lines };
}

// What each operation may cost, in requests (reads + writes), with its writes: { total, writes }.
const BUDGET: Record<string, { total: number; writes: number }> = {
	create: { total: 3, writes: 1 },
	'set-status': { total: 6, writes: 1 },
	'set-title': { total: 5, writes: 1 },
	'add-label': { total: 6, writes: 1 },
	'set-parent': { total: 7, writes: 1 },
	'link blockedBy': { total: 9, writes: 1 },
	comment: { total: 7, writes: 1 },
	// The images: the repository id (ONE read, the numeric id the upload asks for), one upload per image BEFORE the comment, then the
	// comment (the issue is read first, like any write, so a missing task uploads nothing). The 2 writes are 1 upload + 1 comment: 7 (a plain comment) + the repository read + the upload; each further image costs 1 more.
	'comment (1 image)': { total: 9, writes: 2 },
	// An issue with comments and a blocker: the record read after the write has the comments and the blockers, the resolution has not.
	'set-status (3 comments, 1 blocker)': { total: 8, writes: 1 },
	'delete (tombstone)': { total: 9, writes: 2 },
	// Priority in a label (a swap is ONE PATCH), assignee and claim (ONE PATCH of the body each; the claim reads the issue once to
	// resolve the id and once to decide).
	'set-priority (label)': { total: 6, writes: 1 },
	'unset-priority (label)': { total: 5, writes: 1 },
	'set-assignee': { total: 5, writes: 1 },
	claim: { total: 5, writes: 1 },
	release: { total: 5, writes: 1 },
};

const results = new Map<string, Measure>();

describe('request budget of the github writes (ttl 0, fresh process per command)', () => {
	it('measures every common write and stays within its budget', async () => {
		const a = fake.addIssue({ title: 'First task' });
		const b = fake.addIssue({ title: 'Second task' });
		const c = fake.addIssue({ title: 'Third task' });

		results.set('create', await measure(ctx => createTask(ctx, { title: 'New task' })));
		results.set('set-status', await measure(ctx => setStatus(ctx, { id: String(a), status: 'in-progress' })));
		results.set('set-title', await measure(ctx => setTaskText(ctx, { id: String(a), title: 'Renamed' })));
		results.set('add-label', await measure(ctx => addLabel(ctx, { id: String(a), label: 'urgent' })));
		results.set('set-parent', await measure(ctx => setParent(ctx, { id: String(b), parent: String(a) })));
		results.set(
			'link blockedBy',
			await measure(ctx => linkTasks(ctx, { id: String(c), type: 'blockedBy', target: String(a) }))
		);
		results.set('comment', await measure(ctx => addComment(ctx, { id: String(a), text: 'hello' })));
		results.set(
			'comment (1 image)',
			await measure(ctx =>
				addComment(ctx, {
					id: String(a),
					text: 'with an image',
					attachments: [{ name: 'shot.png', mimeType: 'image/png', bytes: new Uint8Array([1, 2, 3]) }],
				})
			)
		);
		const busy = fake.addIssue({ title: 'Busy task' });
		for (const text of ['one', 'two', 'three']) fake.addComment(busy, text);
		fake.addBlockedBy(busy, b);
		results.set(
			'set-status (3 comments, 1 blocker)',
			await measure(ctx => setStatus(ctx, { id: String(busy), status: 'in-progress' }))
		);
		results.set(
			'delete (tombstone)',
			await measure(async ctx => {
				const plan = await planDelete(ctx, { selector: { kind: 'ids', ids: [String(c)] } });
				await executeDelete(ctx, plan);
			})
		);

		const p = fake.addIssue({ title: 'Prioritized task' });
		results.set(
			'set-priority (label)',
			await measure(ctx => setTaskPriority(ctx, { id: String(p), priority: 'high' }))
		);
		results.set('unset-priority (label)', await measure(ctx => clearTaskPriority(ctx, { id: String(p) })));
		results.set('set-assignee', await measure(ctx => setTaskAssignee(ctx, { id: String(p), assignee: 'w1' })));
		results.set('claim', await measure(ctx => claimTask(ctx, { id: String(p), claimedBy: 'w1', renew: true })));
		results.set('release', await measure(ctx => releaseTask(ctx, { id: String(p), claimedBy: 'w1' })));

		const table = [...results].map(
			([name, m]) => `${name.padEnd(36)} ${String(m.total).padStart(3)} requests, ${m.writes} write(s)`
		);
		process.stdout.write(`\nGitHub request budget (fake server, ttl 0)\n${table.join('\n')}\n`);
		for (const [name, m] of results) process.stdout.write(`  ${name}: ${m.lines.join(' | ')}\n`);

		const over = [...results]
			.filter(([name, m]) => m.total > BUDGET[name]!.total || m.writes !== BUDGET[name]!.writes)
			.map(
				([name, m]) =>
					`${name}: ${m.total} requests / ${m.writes} writes, budget ${BUDGET[name]!.total} / ${BUDGET[name]!.writes}`
			);
		expect(over).toEqual([]);
		// Sixteen commands, each a fresh process over a loopback server: slower than the default limit on a busy machine.
	}, 30_000);
});

describe('the request that resolves priorityStorage: auto (the default)', () => {
	beforeEach(() => {
		// The default: no priorityStorage in the config, so `auto`. The fake refuses the definitions (an Issues-only token).
		const file = ownConfigFile(resolveProject({ cwd: projectDir, env: sandbox.env }).storage);
		fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('        priorityStorage: label\n', ''));
	});

	it('a project that never uses a priority pays nothing for it: no request about it on reads and on other writes', async () => {
		const a = fake.addIssue({ title: 'First task' });

		const first = await measure(ctx => setTaskText(ctx, { id: String(a), title: 'Renamed' }));
		const second = await measure(ctx => setTaskText(ctx, { id: String(a), title: 'Renamed again' }));
		const listed = await measure(ctx => listTasks(ctx, {}));

		expect(first.lines.some(line => line.includes('/orgs/'))).toBe(false);
		expect([first.total, second.total]).toEqual([5, 5]);
		expect(listed.lines).toEqual(['GET /issues']);
	});

	it('is paid once by the first priority write of a project, then remembered by the processes', async () => {
		const a = fake.addIssue({ title: 'First task' });

		const first = await measure(ctx => setTaskPriority(ctx, { id: String(a), priority: 'high' }));
		const second = await measure(ctx => clearTaskPriority(ctx, { id: String(a) }));
		const listed = await measure(ctx => listTasks(ctx, {}));

		expect(first.lines.filter(line => line.includes('/orgs/'))).toEqual(['GET /orgs/acme/issue-fields']);
		expect(first.total).toBe(7);
		expect(second.lines.some(line => line.includes('/orgs/'))).toBe(false);
		expect(second.total).toBe(5);
		expect(listed.lines).toEqual(['GET /issues']);
	});
});
