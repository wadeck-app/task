import * as path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		// User order 2026-12-31: at most 2 test workers locally, CI uncapped (a parallel run on the shared desktop slowed it). Set here, never by a CLI flag.
		maxWorkers: process.env.CI ? undefined : 2,
		globals: true,
		environment: 'node',
		include: ['src/**/*.test.ts'],
		exclude: ['**/node_modules/**', '**/dist/**'],
		mockReset: true,
		restoreMocks: true,
		// Real filesystem tests: the longest (migrating contract) takes about 3 s alone on Windows and passes the 5 s default
		// when the four workers all write. A timeout here is a hang guard, not an assertion.
		testTimeout: 20_000,
		// Sets QUEUE_SDK_OFF=1: no test can push to a real queue.
		setupFiles: ['../../scripts/testTempSetup.ts', '../../scripts/testNoFsync.ts', './vitest.setup.ts'],
		// Sweeps the temp dirs an interrupted earlier run left behind.
		globalSetup: ['../../scripts/testTempGlobalSetup.ts'],
	},
	resolve: {
		extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
		// Load task-core from source so tests never run against a stale or missing dist/.
		alias: {
			// The contract suites (they import vitest) are test helpers, not part of the package barrel. Listed first: the
			// shorter key below also matches this path.
			'@wadeck-app/task-core/contract': path.resolve(import.meta.dirname, '../task-core/src/contract/index.ts'),
			'@wadeck-app/task-core': path.resolve(import.meta.dirname, '../task-core/src/index.ts'),
		},
	},
	esbuild: {
		target: 'es2022',
	},
});
