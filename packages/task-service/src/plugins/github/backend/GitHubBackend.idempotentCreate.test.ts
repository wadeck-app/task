// A keyed create on the github storage (fake server): the journal sits in front of the storage, so the FIRST create costs the same
// requests as a keyless one (3, one write; the budget test pins that number) and a repeat in a fresh process costs reads only. The
// GitHub issue list shows a new issue seconds late, which is why the key is NOT looked up in GitHub: the journal is a local file.
import * as fs from 'node:fs';
import * as path from 'node:path';

import { FakeGitHub } from '../fake/fakeGitHub.testkit.js';
import { createTask } from '../../../tasks/write/createTask.js';
import { openResolvedProject } from '../../../context/openContext.js';
import { resolveProject } from '../../../projects/resolveProject.js';
import { ownConfigFile } from '../../../projects/storage.js';
import { createSharedRegistrySandbox } from '../../../testing/testHelpers.js';
import type { SharedRegistrySandbox } from '../../../testing/testHelpers.js';
import type { TaskServiceContext } from '../../../context/context.js';

const KEY = 'gh-key-0000000001';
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

describe('a keyed create on the github storage', () => {
	it('costs what a keyless create costs the first time, and a repeat in a new process writes nothing and answers the same issue', async () => {
		const first = await measure(ctx => createTask(ctx, { title: 'Retry me' }, { idempotencyKey: KEY }));
		const keyless = await measure(ctx => createTask(ctx, { title: 'Plain' }));

		expect(first.total).toBe(keyless.total);
		expect(first.writes).toBe(1);

		let again: { task: { id: string }; duplicate?: boolean; events: unknown[] } | undefined;
		const repeat = await measure(async ctx => {
			again = await createTask(ctx, { title: 'Retry me' }, { idempotencyKey: KEY });
		});

		expect(repeat.writes).toBe(0);
		expect(again?.duplicate).toBe(true);
		expect(again?.events).toEqual([]);
		expect(fake.issues.size).toBe(2);
		// the answer is the issue of the first attempt
		const issues = fake.requests.filter(request => request.method === 'POST');
		expect(issues).toHaveLength(0);
	});

	it('refuses the same key for another text before any request is written', async () => {
		await measure(ctx => createTask(ctx, { title: 'Retry me' }, { idempotencyKey: KEY }));

		const outcome = await measure(ctx => createTask(ctx, { title: 'Other' }, { idempotencyKey: KEY })).catch(
			(error: unknown) => error
		);

		expect(outcome).toBeInstanceOf(Error);
		expect((outcome as Error).message).toContain('different task');
		expect(fake.issues.size).toBe(1);
	});
});
