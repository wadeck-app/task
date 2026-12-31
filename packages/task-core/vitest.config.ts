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
		// Real filesystem and process tests: the longest take seconds on Windows and pass the 5 s default when other work writes
		// on the same disk. A timeout here is a hang guard, not an assertion.
		testTimeout: 20_000,
		// Removes the temp dirs a test leaves; sweeps those an interrupted earlier run left behind.
		setupFiles: ['../../scripts/testTempSetup.ts', '../../scripts/testNoFsync.ts'],
		globalSetup: ['../../scripts/testTempGlobalSetup.ts'],
	},
	resolve: {
		extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
	},
	esbuild: {
		target: 'es2022',
	},
});
