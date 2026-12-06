// Structure of .github/workflows/publish.yml that protects the release path: the packed CLI (ONE launcher-less package,
// no platform package, no native file) is smoke-tested on macOS and Linux runners before publish, and only that package
// is published. The shim and the scripts are copies of the ci-templates launcher-less set.
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import { describe, expect, it } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(__dirname, '..', '..', '..');
// The platforms task supports (owner decision: win32-x64, darwin-arm64 and linux-x64; no Intel Mac).
const PLATFORMS = 'win32-x64,darwin-arm64,linux-x64';

interface Step {
	name?: string;
	run?: string;
	uses?: string;
	env?: Record<string, string>;
}
interface Job {
	needs?: string | string[];
	if?: string;
	'continue-on-error'?: boolean;
	'runs-on'?: string;
	strategy?: { matrix?: { os?: string[] } };
	steps?: Step[];
}
const workflow = load(readFileSync(path.join(REPO, '.github', 'workflows', 'publish.yml'), 'utf8')) as {
	jobs: Record<string, Job>;
};

const runs = (job: Job): string[] => (job.steps ?? []).flatMap(s => (s.run === undefined ? [] : [s.run]));

describe('publish workflow', () => {
	it('has the packed-smoke job on an Apple silicon (arm64) macOS runner and a Linux x64 runner only', () => {
		const smoke = workflow.jobs['packed-smoke'];
		expect(smoke, 'job packed-smoke').toBeDefined();
		const os = smoke.strategy?.matrix?.os ?? [];
		expect(os).toContain('macos-latest');
		expect(os).toEqual(['macos-latest', 'ubuntu-latest']);
		expect(smoke['runs-on']).toContain('matrix.os');
	});

	// A smoke job that never got a runner ends `cancelled` after 15 minutes (macos-14 twice, macos-latest once in run
	// 43511865443) and blocked the publish; only a real `failure` of the packed CLI must stop it.
	it('publish waits for packed-smoke and is stopped only by its failure, not by a smoke job that got no runner', () => {
		const publish = workflow.jobs.publish;
		expect([publish.needs].flat()).toEqual(['build-and-test', 'packed-smoke']);
		expect(publish.if).toContain('!cancelled()');
		expect(publish.if).toContain("needs.build-and-test.result == 'success'");
		expect(publish.if).toContain("needs.packed-smoke.result != 'failure'");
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
		expect(step?.run).toContain('generate-dist-package.sh task:app-module/');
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

	it('versions and publishes ONE package (task-cli-dist) and uploads only that directory', () => {
		const raw = readFileSync(path.join(REPO, '.github', 'workflows', 'publish.yml'), 'utf8');
		expect(raw).toContain('packages/task-cli-dist');
		expect(raw).not.toMatch(/task-cli-(win32|darwin|linux)-/);
	});

	it('only uses actions the workflow already used before (checkout, setup-node, upload/download-artifact, compute-version)', () => {
		const used = Object.values(workflow.jobs).flatMap(j => (j.steps ?? []).flatMap(s => (s.uses ? [s.uses] : [])));
		for (const u of used) {
			expect(u, u).toMatch(
				/^(actions\/(checkout|setup-node)@v5|actions\/(upload|download)-artifact@v4|wadeck-app\/ci-templates\/\.github\/actions\/compute-version@main)$/
			);
		}
	});
});
