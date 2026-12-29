// Structure of .github/workflows/publish.yml that protects the release path: the packed CLI (ONE launcher-less package,
// no platform package, no native file) is smoke-tested on a Linux runner before publish, and only that package
// is published. The Windows and macOS checks live in the advisory cross-os.yml (decision of the user, 2026-12-21). The shim and the scripts are copies of the ci-templates launcher-less set.
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import { describe, expect, it } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(__dirname, '..', '..', '..', '..');
// The platforms task supports (owner decision: win32-x64, darwin-arm64 and linux-x64; no Intel Mac).
const PLATFORMS = 'win32-x64,darwin-arm64,linux-x64';

interface Step {
	name?: string;
	run?: string;
	uses?: string;
	env?: Record<string, string>;
	with?: Record<string, string>;
}
interface Job {
	needs?: string | string[];
	if?: string;
	'continue-on-error'?: boolean;
	permissions?: Record<string, string>;
	'runs-on'?: string;
	strategy?: { matrix?: { os?: string[] } };
	steps?: Step[];
}
const workflow = load(readFileSync(path.join(REPO, '.github', 'workflows', 'publish.yml'), 'utf8')) as {
	jobs: Record<string, Job>;
};
const crossOs = load(readFileSync(path.join(REPO, '.github', 'workflows', 'cross-os.yml'), 'utf8')) as {
	name: string;
	on: Record<string, unknown>;
	concurrency?: { 'cancel-in-progress'?: boolean };
	permissions?: Record<string, string>;
	jobs: Record<string, Job>;
};

const runs = (job: Job): string[] => (job.steps ?? []).flatMap(s => (s.run === undefined ? [] : [s.run]));

describe('publish workflow', () => {
	// The Windows and macOS runners are not always available (a leg waits 15 to 25 minutes, then ends `cancelled`): the main workflow
	// runs on Linux only and never waits for them (user decision, 2026-12-21).
	it('has no OS matrix: every job of the main workflow runs on ubuntu-latest', () => {
		for (const [name, job] of Object.entries(workflow.jobs)) {
			expect(job['runs-on'], name).toBe('ubuntu-latest');
			expect(job.strategy, name).toBeUndefined();
		}
		expect(workflow.jobs['smoke-gate']).toBeUndefined();
	});

	it('publish waits for build-and-test and packed-smoke only, never for a Windows or macOS job', () => {
		const publish = workflow.jobs.publish;
		expect([publish.needs].flat()).toEqual(['build-and-test', 'packed-smoke']);
		expect(publish.if).toContain('!cancelled()');
		expect(publish.if).toContain("needs.build-and-test.result == 'success'");
		expect(publish.if).toContain("needs.packed-smoke.result == 'success'");
		expect(publish.if).toContain("github.event_name == 'push'");
	});

	it('packed-smoke blocks (no continue-on-error), needs only build-and-test, runs on the packed artifact', () => {
		const smoke = workflow.jobs['packed-smoke'];
		expect(smoke['continue-on-error']).toBeUndefined();
		expect([smoke.needs].flat()).toEqual(['build-and-test']);
		const steps = smoke.steps ?? [];
		expect(steps.some(st => st.uses?.startsWith('actions/download-artifact'))).toBe(true);
		expect(runs(smoke).join('\n')).toContain('smoke-packed-dist.sh');
	});

	// File modes are dropped by the artifact transfer: nothing restores them any more, the smoke runs the INSTALLED
	// command (npm makes the `bin` entry executable), so a step restoring exec bits would be dead code.
	it('has no exec-bit restore step and no platform-package step: the shim is the only executable', () => {
		const raw = readFileSync(path.join(REPO, '.github', 'workflows', 'publish.yml'), 'utf8');
		expect(raw).not.toMatch(/restore-exec-bits|generate-platform-packages|smoke-packed\.sh|optionalDependencies/);
	});

	it('runs the smoke script on the packed artifact and every ci-templates script it references exists', () => {
		const smokeRuns = runs(workflow.jobs['packed-smoke']).join('\n');
		expect(smokeRuns).toContain('smoke-packed-dist.sh');
		for (const script of ['smoke-packed-dist.sh', 'generate-dist-package.sh']) {
			expect(existsSync(path.join(REPO, 'packages', 'task-cli', 'ci', 'scripts', script)), script).toBe(true);
		}
		expect(existsSync(path.join(REPO, 'packages', 'task-cli', 'ci', 'templates', 'bin-shim.js.tmpl'))).toBe(true);
		// The legacy launcher files must be gone, or the next sync would resurrect the Go path.
		for (const gone of ['generate-platform-packages.sh', 'restore-exec-bits.sh', 'smoke-packed.sh']) {
			expect(existsSync(path.join(REPO, 'packages', 'task-cli', 'ci', 'scripts', gone)), gone).toBe(false);
		}
		expect(existsSync(path.join(REPO, 'packages', 'task-cli', 'ci', 'templates', 'bin-launcher.js.tmpl'))).toBe(false);
	});

	// Owner decision: Intel Macs are not supported, so nothing builds, packs, tests or publishes for them.
	it('has no trace of Intel macOS (darwin-x64 package, x64 mac runner)', () => {
		const raw = readFileSync(path.join(REPO, '.github', 'workflows', 'publish.yml'), 'utf8');
		expect(raw).not.toMatch(/darwin-x64|darwin_amd64|macos-13|macos-15-intel|macos-\w+-large/);
		const published = runs(workflow.jobs.publish).join('\n');
		// No platform package is published any more (the Go launcher is gone): the main package only.
		expect(published).not.toMatch(/task-cli-(win32|darwin|linux)/);
		expect(raw).not.toMatch(/build-launcher|Build Go launchers|launcher-go/);
	});

	// The scripts are synchronized copies of ci-templates (commit 0099d00) and know darwin-x64; task never asks for it:
	// every call site passes the explicit list below, in the canonical argument conventions.
	it('copy-binaries.sh copies the bundles only (no launcher binary, no darwin-x64 / amd64 mac reference)', () => {
		const raw = readFileSync(path.join(REPO, 'packages', 'task-cli', 'ci', 'scripts', 'copy-binaries.sh'), 'utf8');
		expect(raw).not.toMatch(/darwin-x64|darwin_amd64|x86_64|launcher-go|\.exe/);
		expect(raw).toContain('task.cjs');
		expect(raw).toContain('task-actor.cjs');
	});

	// The company MDM flags the unsigned Go executable and task has no daemon: nothing builds a launcher any more.
	it('builds no Go launcher: no build step, no npm script, no singleton-daemon-kit dependency, no build script file', () => {
		const raw = readFileSync(path.join(REPO, '.github', 'workflows', 'publish.yml'), 'utf8');
		expect(raw).not.toMatch(/build-launcher|Build Go launchers|launcher-go/);
		for (const manifest of [path.join(REPO, 'package.json'), path.join(REPO, 'packages', 'task-cli', 'package.json')]) {
			const text = readFileSync(manifest, 'utf8');
			expect(text, manifest).not.toMatch(/build-launcher|singleton-daemon-kit/);
		}
		for (const file of ['build-launcher.mjs']) {
			expect(existsSync(path.join(REPO, 'packages', 'task-cli', 'ci', 'scripts', file)), file).toBe(false);
		}
		expect(existsSync(path.join(REPO, 'packages', 'task-cli', 'ci', 'launcher-task.config.json'))).toBe(false);
	});

	it('generate-dist-package.sh gets PLATFORMS=win32-x64,darwin-arm64,linux-x64 explicitly', () => {
		const build = workflow.jobs['build-and-test'];
		const step = (build.steps ?? []).find(s => s.run?.includes('generate-dist-package.sh'));
		expect(step, 'generate step').toBeDefined();
		expect(step?.env?.PLATFORMS).toBe(PLATFORMS);
		expect(step?.run).toContain('generate-dist-package.sh task:app-module/:task-actor.cjs');
	});

	it('the build job verifies the stamped dist package BEFORE uploading it', () => {
		const steps = workflow.jobs['build-and-test'].steps ?? [];
		const verify = steps.findIndex(s => s.run?.includes('verify-dist-package.sh'));
		const stamp = steps.findIndex(s => s.run?.includes('npm pkg set version'));
		const upload = steps.findIndex(s => s.uses?.startsWith('actions/upload-artifact'));
		expect(verify, 'verify step').toBeGreaterThan(-1);
		expect(verify).toBeGreaterThan(stamp);
		expect(verify).toBeLessThan(upload);
		expect(steps[verify]?.run).toContain(
			'verify-dist-package.sh packages/task-cli-dist task "${{ steps.version.outputs.version }}"'
		);
	});

	it('packed-smoke calls smoke-packed-dist.sh <packages dir> task <version> <platforms>, judging `cli version` too', () => {
		const step = (workflow.jobs['packed-smoke'].steps ?? []).find(s => s.run?.includes('smoke-packed-dist.sh'));
		expect(step?.run).toContain(
			`smoke-packed-dist.sh packages task "\${{ needs.build-and-test.outputs.version }}" ${PLATFORMS}`
		);
		// `cli version` goes through the CLI's own command tree (task-specific extra command of the shared smoke script).
		expect(step?.env?.SMOKE_VERSION_COMMANDS).toBe('--version;cli version');
	});

	// Runs 189 (queued long) and 190 published in the opposite order on 2026-12-08: the older version took `latest` back and the
	// updater kept installing it. An older version goes under another tag, loudly.
	it('an older version never takes the tag latest from a newer one: it is published as superseded, with a warning', () => {
		const publish = (workflow.jobs.publish.steps ?? []).find(s => s.run?.includes('npm publish'));
		expect(publish?.run).toContain('npm view @wadeck-app/task-cli dist-tags.latest');
		expect(publish?.run).toContain('sort -V');
		expect(publish?.run).toContain('::warning::');
		expect(publish?.run).toContain('TAG="superseded"');
		expect(publish?.run).toContain('npm publish --tag "$TAG"');
	});

	it('versions and publishes ONE package (task-cli-dist) and uploads only that directory', () => {
		const raw = readFileSync(path.join(REPO, '.github', 'workflows', 'publish.yml'), 'utf8');
		expect(raw).toContain('packages/task-cli-dist');
		expect(raw).not.toMatch(/task-cli-(win32|darwin|linux)-/);
	});

	it('only uses actions the workflows already used before (checkout, setup-node, upload/download-artifact, compute-version)', () => {
		const used = [...Object.values(workflow.jobs), ...Object.values(crossOs.jobs)].flatMap(j => (j.steps ?? []).flatMap(s => (s.uses ? [s.uses] : [])));
		for (const u of used) {
			expect(u, u).toMatch(
				/^(actions\/(checkout|setup-node)@v5|actions\/(upload|download)-artifact@v4|wadeck-app\/ci-templates\/\.github\/actions\/compute-version@main)$/
			);
		}
	});
});

// Post-publish gate: the published version is installed from the registry on the three systems, updated from the previous
// published one, rolled back and updated again, with the shared scripts of @wadeck-app/shared-cli (ci/verify): no copy here.
describe('verify-published job (shared post-publish gates of shared-cli)', () => {
	const HOOKS = 'packages/task-cli/ci/scripts/task-verify-hooks.sh';
	const job = workflow.jobs['verify-published'] as Job & { env?: Record<string, string> };

	it('exists, runs after publish only, on Linux (Windows and macOS: cross-os.yml), and is not a gate of publish', () => {
		expect(job, 'job verify-published').toBeDefined();
		expect([job.needs ?? []].flat()).toEqual(expect.arrayContaining(['build-and-test', 'publish']));
		expect(job.if).toContain("needs.publish.result == 'success'");
		expect(job['runs-on']).toBe('ubuntu-latest');
		expect([workflow.jobs['publish'].needs ?? []].flat()).not.toContain('verify-published');
	});

	it('gives the shared scripts the package, the command and the hooks of task', () => {
		expect(job.env?.VERIFY_PACKAGE).toBe('@wadeck-app/task-cli');
		expect(job.env?.VERIFY_BIN).toBe('task');
		expect(job.env?.VERIFY_HOOKS).toBe(HOOKS);
		// task reads XDG_CONFIG_HOME only (the updater no longer reads TASK_CONFIG_DIR): no config-folder variable to pin
		expect(job.env?.VERIFY_CONFIG_DIR_VAR).toBeUndefined();
		expect(existsSync(path.join(REPO, ...HOOKS.split('/')))).toBe(true);
	});

	it('runs verify-install.sh then verify-update.sh of shared-cli on the version that was built', () => {
		const steps = job.steps ?? [];
		const install = steps.findIndex(s => s.run?.includes('verify-install.sh'));
		const update = steps.findIndex(s => s.run?.includes('verify-update.sh'));
		expect(install, 'verify-install step').toBeGreaterThan(-1);
		expect(update, 'verify-update step').toBeGreaterThan(install);
		for (const [index, script] of [
			[install, 'verify-install.sh'],
			[update, 'verify-update.sh'],
		] as const) {
			expect(steps[index]?.run).toBe(
				`bash node_modules/@wadeck-app/shared-cli/ci/verify/${script} "\${{ needs.build-and-test.outputs.version }}"`
			);
			expect(steps[index]?.env?.NODE_AUTH_TOKEN).toBe('${{ secrets.GITHUB_TOKEN }}');
		}
		// the scripts come from node_modules: dependencies are installed first, without running install scripts
		const deps = steps.findIndex(s => s.run === 'npm ci --ignore-scripts');
		expect(deps, 'npm ci step').toBeGreaterThan(-1);
		expect(deps).toBeLessThan(install);
	});

	it('removes the block by hand for a previous build that predates --allow-blocked, and says why', () => {
		expect(job.env?.VERIFY_UNBLOCK).toBe('remove');
	});

	it('holds no copy of the shared verify scripts', () => {
		const dir = path.join(REPO, 'packages', 'task-cli', 'ci', 'scripts');
		for (const copy of ['verify-lib.sh', 'verify-install.sh', 'verify-update.sh', 'lib.sh', 'previous-version.mjs', 'free-port.mjs', 'annotate-failure.mjs']) {
			expect(existsSync(path.join(dir, copy)), `${copy} must live in shared-cli only`).toBe(false);
		}
	});

	it('the pinned shared-cli ships the verify scripts and the hooks it calls', () => {
		const verify = path.join(REPO, 'node_modules', '@wadeck-app', 'shared-cli', 'ci', 'verify');
		for (const file of ['lib.sh', 'verify-install.sh', 'verify-update.sh', 'previous-version.mjs', 'free-port.mjs', 'README.md']) {
			expect(existsSync(path.join(verify, file)), `${verify}/${file}: run npm update @wadeck-app/shared-cli (>= 2026.12.6-057)`).toBe(true);
		}
		const hooks = readFileSync(path.join(REPO, ...HOOKS.split('/')), 'utf8');
		for (const hook of ['verify_hook_isolate', 'verify_hook_install', 'verify_hook_after_update', 'verify_hook_after_rollback']) {
			expect(hooks, hook).toContain(`${hook}()`);
		}
	});
});

// Windows and macOS: a workflow of their own, advisory, so the main one never waits for an unavailable runner. No check was lost: the macOS
// packed smoke and the Windows / macOS verify-published ran there before (no test job ever ran on those systems).
describe('cross-os workflow (advisory, Windows and macOS)', () => {
	it('is triggered by the end of the main workflow only, never by a push (queue wait ci would then wait for it too)', () => {
		expect(Object.keys(crossOs.on)).toEqual(['workflow_run']);
		expect(crossOs.on['workflow_run']).toMatchObject({ workflows: ['Publish @wadeck-app/task-cli'], types: ['completed'] });
		expect(crossOs.name).toBe('Cross-OS (advisory)');
	});

	it('supersedes a stale run and may read the artifacts of the main run', () => {
		expect(crossOs.concurrency?.['cancel-in-progress']).toBe(true);
		expect(crossOs.permissions?.['actions']).toBe('read');
	});

	it('runs the packed smoke on an Apple silicon (arm64) macOS runner, on the artifact of the main run, after a successful main run', () => {
		const smoke = crossOs.jobs['packed-smoke'];
		expect(smoke['runs-on']).toBe('macos-latest');
		expect(smoke.if).toContain("workflow_run.conclusion == 'success'");
		const download = (smoke.steps ?? []).find(st => st.uses?.startsWith('actions/download-artifact'));
		expect(download?.with?.['run-id']).toBe('${{ github.event.workflow_run.id }}');
		expect(download?.with?.['name']).toBe('task-cli-packages');
		const step = (smoke.steps ?? []).find(st => st.run?.includes('smoke-packed-dist.sh'));
		expect(step?.run).toContain(`smoke-packed-dist.sh packages task "\${{ steps.version.outputs.version }}" ${PLATFORMS}`);
		expect(step?.env?.SMOKE_VERSION_COMMANDS).toBe('--version;cli version');
	});

	it('verifies the published version on Windows and macOS after a successful push run only', () => {
		const job = crossOs.jobs['verify-published'] as Job & { env?: Record<string, string> };
		expect(job.strategy?.matrix?.os).toEqual(['windows-latest', 'macos-latest']);
		expect(job.if).toContain("workflow_run.conclusion == 'success'");
		expect(job.if).toContain("workflow_run.event == 'push'");
		expect(job.env?.VERIFY_PACKAGE).toBe('@wadeck-app/task-cli');
		expect(job.env?.VERIFY_BIN).toBe('task');
		expect(job.env?.VERIFY_HOOKS).toBe('packages/task-cli/ci/scripts/task-verify-hooks.sh');
		expect(job.env?.VERIFY_UNBLOCK).toBe('remove');
		const steps = job.steps ?? [];
		const install = steps.findIndex(st => st.run?.includes('verify-install.sh'));
		const update = steps.findIndex(st => st.run?.includes('verify-update.sh'));
		expect(install).toBeGreaterThan(-1);
		expect(update).toBeGreaterThan(install);
		for (const index of [install, update]) {
			expect(steps[index]?.run).toContain('"${{ steps.version.outputs.version }}"');
			expect(steps[index]?.env?.NODE_AUTH_TOKEN).toBe('${{ secrets.GITHUB_TOKEN }}');
		}
		expect(steps.some(st => st.with?.['ref'] === undefined && st.uses === 'actions/checkout@v5')).toBe(false);
	});

	it('works on the commit of the main run (its scripts and lockfile), not on the default branch', () => {
		for (const [name, job] of Object.entries(crossOs.jobs)) {
			const checkout = (job.steps ?? []).find(st => st.uses === 'actions/checkout@v5');
			expect(checkout?.with?.['ref'], name).toBe('${{ github.event.workflow_run.head_sha }}');
		}
	});

	it('no job of the main workflow depends on a cross-os job (advisory only)', () => {
		const raw = readFileSync(path.join(REPO, '.github', 'workflows', 'publish.yml'), 'utf8');
		expect(raw).not.toMatch(/windows-latest|macos-latest/);
	});
});
