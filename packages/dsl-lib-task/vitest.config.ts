import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/*
 * Two suites with different needs, hence two projects:
 *  - ui:  the React components and helpers under src/. jsdom; dsl-ui and dsl-renderer resolve to their dist.
 *  - lib: the packaged module under test/. Plain Node (esbuild, which `app-core-cli package` runs, refuses to start
 *         in jsdom), and one global setup that builds the stylesheet and packages the module once for all of them.
 */
export default defineConfig({
	test: {
		// User order 2026-12-11: at most 4 test workers (a parallel run on the shared desktop slowed it). Set here, never by a CLI flag.
		maxWorkers: 4,
		projects: [
			{
				plugins: [react()],
				test: {
					name: 'ui',
					root: import.meta.dirname,
					environment: 'jsdom',
					globals: true,
					setupFiles: ['./src/test-setup.ts'],
					include: ['src/**/*.test.tsx', 'src/**/*.test.ts'],
					// The first jsdom render of a generated entry takes about 3 s alone and passed 5 s under load (other sessions share the machine).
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
		],
	},
});
