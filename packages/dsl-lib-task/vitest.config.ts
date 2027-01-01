import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// A test file that calls vi.mock goes here.
const MODULE_MOCKING_TESTS = ['src/compat/olderShell.test.tsx'];

/*
 * Suites with different needs, hence separate projects:
 *  - ui:  the React components and helpers under src/. jsdom; dsl-ui and dsl-renderer resolve to their dist. Test files of a
 *         worker share one module cache (`isolate: false`): importing the dsl-ui barrel costs seconds, and was paid per file.
 *         src/testing/test-setup.ts undoes what a test leaves behind (DOM, timers, globals, storage).
 *  - ui-isolated: the files that replace a module with vi.mock, which a shared module cache would not honour.
 *  - lib: the packaged module under test/. Plain Node (esbuild, which `app-core-cli package` runs, refuses to start
 *         in jsdom), and one global setup that builds the stylesheet and packages the module once for all of them.
 */
// Also imported by the root config: a run from the root does not read the projects nested in a package config.
export const PROJECTS = [
	{
		plugins: [react()],
		test: {
			name: 'ui',
			root: import.meta.dirname,
			environment: 'jsdom',
			globals: true,
			isolate: false,
			unstubGlobals: true,
			restoreMocks: true,
			setupFiles: ['./src/testing/test-setup.ts'],
			include: ['src/**/*.test.tsx', 'src/**/*.test.ts'],
			exclude: MODULE_MOCKING_TESTS,
			// The first jsdom render of a generated entry takes about 3 s alone and passed 5 s under load (other sessions share the machine).
			testTimeout: 20_000,
		},
	},
	{
		plugins: [react()],
		test: {
			name: 'ui-isolated',
			root: import.meta.dirname,
			environment: 'jsdom',
			globals: true,
			setupFiles: ['./src/testing/test-setup.ts'],
			include: MODULE_MOCKING_TESTS,
			testTimeout: 20_000,
		},
	},
	{
		test: {
			name: 'lib',
			root: import.meta.dirname,
			// The sweep of stale temp dirs first, then the packaging.
			globalSetup: ['../../scripts/testTempGlobalSetup.ts', './test/global-setup.ts'],
			setupFiles: ['../../scripts/testTempSetup.ts', './test/test-setup.ts'],
			globals: true,
			environment: 'node',
			restoreMocks: true,
			include: ['test/**/*.test.{ts,tsx}'],
			// Packaging the module and parsing the components with ts-morph are slow on a loaded runner.
			testTimeout: 60_000,
			hookTimeout: 120_000,
		},
	},
];

export default defineConfig({
	test: {
		// User order 2026-12-31: at most 2 test workers locally, CI uncapped (a parallel run on the shared desktop slowed it). Set here, never by a CLI flag.
		maxWorkers: process.env.CI ? undefined : 2,
		projects: PROJECTS,
	},
});
