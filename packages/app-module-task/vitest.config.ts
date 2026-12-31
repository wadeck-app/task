import * as path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		// User order 2026-12-31: at most 2 test workers locally, CI uncapped (a parallel run on the shared desktop slowed it). Set here, never by a CLI flag.
		maxWorkers: process.env.CI ? undefined : 2,
		globals: true,
		environment: 'node',
		restoreMocks: true,
		// Sets QUEUE_SDK_OFF=1: no test, nor the app-core it spawns, can push to a real queue.
		setupFiles: ['../../scripts/testTempSetup.ts', '../../scripts/testNoFsync.ts', './src/backend/vitest.setup.ts'],
		// Sweeps the temp dirs an interrupted earlier run left behind.
		globalSetup: ['../../scripts/testTempGlobalSetup.ts'],
		include: ['src/**/*.test.ts'],
		// The real-server test spawns app-core and packages the module: it has its own, longer timeouts.
		testTimeout: 15_000,
	},
	resolve: {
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
});
