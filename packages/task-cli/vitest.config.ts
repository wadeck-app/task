import * as fs from 'node:fs';
import * as path from 'node:path';
import { type Plugin, defineConfig } from 'vitest/config';

// Resolve .js imports to .ts source files during testing (ESM -> TypeScript)
function resolveJsToTs(): Plugin {
	return {
		name: 'resolve-js-to-ts',
		enforce: 'pre',
		resolveId(source, importer) {
			if (!importer || !source.startsWith('.')) return null;
			const tsPath = path.resolve(path.dirname(importer), source.replace(/\.js$/, '.ts'));
			if (fs.existsSync(tsPath)) return tsPath;
			return null;
		},
	};
}

export default defineConfig({
	plugins: [resolveJsToTs()],
	// Replace the esbuild bundle-time constant so updater tests see a real version string.
	define: {
		__TASK_CLI_VERSION__: '"2026.01.01-000000-0-TEST0000"',
	},
	test: {
		// User order 2026-12-31: at most 2 test workers locally, CI uncapped (a parallel run on the shared desktop slowed it). Set here, never by a CLI flag.
		maxWorkers: process.env.CI ? undefined : 2,
		globals: true,
		environment: 'node',
		include: ['src/**/*.test.ts'],
		exclude: ['**/node_modules/**', '**/dist/**'],
		mockReset: true,
		// Several tests spawn the CLI bundle (self-check, updater): a few seconds alone, past the default 5 s on a machine shared with other sessions.
		testTimeout: 20_000,
		restoreMocks: true,
		// Points XDG_CONFIG_HOME at a temp dir so no test touches the real ~/.config/task.
		setupFiles: ['../../scripts/testTempSetup.ts', '../../scripts/testNoFsync.ts', './vitest.setup.ts'],
		// Sweeps the temp dirs an interrupted earlier run left behind.
		// The sweep, then the CLI bundle the subprocess tests run.
		globalSetup: ['../../scripts/testTempGlobalSetup.ts', './vitest.globalSetup.ts'],
	},
	resolve: {
		extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
		// Load task-core and task-service from source so tests never run against a stale or missing dist/.
		alias: {
			'@wadeck-app/task-core': path.resolve(import.meta.dirname, '../task-core/src/index.ts'),
			// The fake GitHub server of the github storage tests (test-only, Node http): listed first, the shorter key also matches.
			'@wadeck-app/task-service/fakeGitHub': path.resolve(
				import.meta.dirname,
				'../task-service/src/plugins/github/fake/fakeGitHub.testkit.ts'
			),
			// The fake GitLab server of the gitlab storage tests (test-only, Node http).
			'@wadeck-app/task-service/fakeGitLab': path.resolve(
				import.meta.dirname,
				'../task-service/src/plugins/gitlab/fake/fakeGitLab.testkit.ts'
			),
			'@wadeck-app/task-service': path.resolve(import.meta.dirname, '../task-service/src/index.ts'),
		},
	},
	esbuild: {
		target: 'es2022',
	},
});
