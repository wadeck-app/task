// Integration tests for the task updater entry point.
// These tests build task-updater.cjs with a fixed test version into a temp dir and execute it directly (the whole
// `npm run bundle` is exercised by the "Bundle" step of publish.yml).
// They verify that `task cli update` (UPDATER_FORCE=1) produces output (not silent).
//
// Isolation (incident 2026-10-24/25: a repo-built bundle ran a real `npm install -g` and the global CLI vanished):
// the updater only ever sees the throwaway tree of createIsolatedCliEnv (config dir, HOME, npm prefix and cache,
// npmrc) and an unreachable registry, so even a bug cannot install, uninstall or read anything real.
import { build } from 'esbuild';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createIsolatedCliEnv, type IsolatedCliEnv, spawnIsolated } from '../../release/isolatedCliEnv.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// packages/task-cli package root (1 level up from src/)
const packageRoot = path.resolve(__dirname, '..', '..', '..');

// A CalVer shape on purpose: the dev-build guard (non-CalVer versions refuse to update) must not hide these runs.
// The registry is unreachable, so no install can happen whatever the version.
const TEST_VERSION = '2026.01.01-001-deadbeef';

let bundleDir: string;
let updaterBundlePath: string;

// Same entry point, options and defines as the updater build of ci/scripts/bundle.ts.
beforeAll(async () => {
	bundleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-updater-bundle-'));
	updaterBundlePath = path.join(bundleDir, 'task-updater.cjs');
	await build({
		entryPoints: [path.join(packageRoot, 'src', 'task-updater-entry.ts')],
		bundle: true,
		platform: 'node',
		target: 'node24',
		format: 'cjs',
		outfile: updaterBundlePath,
		external: [],
		supported: { 'top-level-await': false },
		define: { 'import.meta.url': '__importMetaUrl', __TASK_CLI_VERSION__: JSON.stringify(TEST_VERSION) },
		banner: { js: `const __importMetaUrl = require('node:url').pathToFileURL(__filename).href;` },
		logLevel: 'warning',
	});
}, 120000);

afterAll(() => {
	fs.rmSync(bundleDir, { recursive: true, force: true });
});

let iso: IsolatedCliEnv | undefined;
afterEach(() => {
	iso?.cleanup();
	iso = undefined;
});

/** Runs the updater bundle as `task cli update` does (UPDATER_FORCE=1) inside the isolated tree. */
function runUpdater(setup?: (configDir: string) => void): { combined: string; stdout: string; stderr: string } {
	iso = createIsolatedCliEnv({ extra: { UPDATER_FORCE: '1', UPDATER_PKG_NAME: '@wadeck-app/task-cli' } });
	setup?.(iso.configDir);
	const result = spawnIsolated(updaterBundlePath, [], iso);
	const stdout = result.stdout ?? '';
	const stderr = result.stderr ?? '';
	return { combined: stdout + stderr, stdout, stderr };
}

describe('task cli update -- produces output', () => {
	it('writes at least one line to stdout when UPDATER_FORCE=1', () => {
		const { combined, stdout, stderr } = runUpdater();
		// Must produce at least one line of output
		expect(
			combined.trim().length,
			`Expected output from updater but got none. stdout: "${stdout}" stderr: "${stderr}"`
		).toBeGreaterThan(0);
		// The outcome must be attributed to the updater and name the failure, not just be non-empty.
		expect(combined).toContain('[task-updater]');
		expect(combined).toContain('version fetch failed');
		// The status block is always printed, and never the old vague "unexpected" message.
		expect(combined).toContain('[task-updater] current:');
		expect(combined).toContain('[task-updater] latest:');
		expect(combined).toContain('[task-updater] status:  update check failed --');
		expect(combined).not.toContain('unexpected');
	});

	it('an explicit update overrides autoUpdate: false, says so, and works in the REAL config folder (no temp copy)', () => {
		let realConfigDir = '';
		const { combined } = runUpdater(configDir => {
			realConfigDir = configDir;
			fs.writeFileSync(path.join(configDir, 'config.yml'), 'autoUpdate: false\n');
		});
		// never reported as skipped: shared-updater logs the override and goes on (here the registry is unreachable)
		expect(combined).not.toContain('skipped -- autoUpdate is disabled');
		expect(combined).toContain('overriding autoUpdate: false');
		expect(combined).not.toContain('unexpected');
		// the log of the run is in the real folder: update-state.json / blocked-versions.json land there too, where `cli rollback` reads
		expect(fs.existsSync(path.join(realConfigDir, 'logs'))).toBe(true);
	});

	it('ignores a stale state file left over from a previous run', () => {
		const { combined } = runUpdater(configDir => {
			// Simulate a prior run that successfully updated, long before this run starts.
			fs.writeFileSync(
				path.join(configDir, 'update-state.json'),
				JSON.stringify({
					status: 'success',
					currentVersion: '0.0.0-ancient',
					targetVersion: '0.0.0-also-ancient',
					timestamp: Date.now() - 60 * 60 * 1000,
				})
			);
		});
		// This run's own outcome (fetch failed, since the registry is unreachable) must win
		// over the stale leftover 'success' state -- never report a success that didn't happen.
		expect(combined).toContain('[task-updater] status:  update check failed --');
		expect(combined).not.toContain('status:  updated to');
		expect(combined).not.toContain('unexpected');
	});

	it('never touches an npm global prefix: the isolated prefix stays empty', () => {
		runUpdater();
		expect(fs.readdirSync(iso!.npmPrefix)).toEqual([]);
	});
});
