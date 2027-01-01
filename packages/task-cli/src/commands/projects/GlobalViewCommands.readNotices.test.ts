import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FakeGitHub } from '@wadeck-app/task-service/fakeGitHub';
import { ownConfigFile } from '@wadeck-app/task-service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runTaskCommand } from '../../TaskIndex.js';
import { registerTestProject } from '../../tests/testHelpers.js';

// A read across projects releases each project at once: what its reads want the user to know must be said before that.

const TOKEN_VARIABLE = 'TASK_CLI_NOTICE_TEST_GITHUB_TOKEN';

let root: string;
let fake: FakeGitHub;
let stderr: string[];

beforeEach(async () => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-global-shared-'));
	vi.stubEnv('XDG_CONFIG_HOME', path.join(root, 'xdg'));
	fake = await FakeGitHub.start({ repo: 'acme/shop' });
	vi.stubEnv(TOKEN_VARIABLE, fake.token);
	stderr = [];
	vi.spyOn(process.stderr, 'write').mockImplementation(chunk => {
		stderr.push(String(chunk));
		return true;
	});
});

afterEach(async () => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	await fake.stop();
	fs.rmSync(root, { recursive: true, force: true });
});

async function githubProject(): Promise<void> {
	const project = await registerTestProject(path.join(root, 'shop-dir'), { name: 'shop' });
	fs.writeFileSync(
		ownConfigFile(project.storage),
		`statuses:
    - backlog
    - { name: done, terminal: true }
storage:
    type: github
    options:
        repo: acme/shop
        baseUrl: ${fake.baseUrl}
        tokenEnv: ${TOKEN_VARIABLE}
        cache: { ttlSeconds: 0 }
        timeoutSeconds: 1
        writeSpacingSeconds: 0
        statusMap:
            backlog: { state: open }
            done: { state: closed }
`
	);
}

describe('the cross-project reads and the read notices', () => {
	it.each([
		[['list', '--all-projects']],
		[['--json', 'list', '--all-projects']],
		[['projects', 'summary']],
		[['--json', 'projects', 'summary']],
	])('%j says on stderr, under the project name, that stale data was served', async args => {
		await githubProject();
		fake.addIssue({ title: 'Alpha' });
		await runTaskCommand(['list', '--all-projects'], root);
		expect(stderr.join('')).toBe('');
		await fake.stop();

		const result = await runTaskCommand(args, root);

		expect(result.exitCode).toBe(0);
		expect(result.output).toContain(args.includes('summary') ? 'shop' : 'Alpha');
		expect(stderr.join('')).toMatch(/^warning: shop: .*showing what was read on /);
	});
});
