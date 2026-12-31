import { defineConfig } from 'vitest/config';

// Static checks over the sources of all packages: no build needed, no package-specific setup.
// Run from the repository root: vitest run --root architecture
export default defineConfig({
	test: {
		// User order 2026-12-31: at most 2 test workers locally, CI uncapped (a parallel run on the shared desktop slowed it). Set here, never by a CLI flag.
		maxWorkers: process.env.CI ? undefined : 2,
		environment: 'node',
		include: ['*.test.ts'],
		// Sweeps the temp dirs an interrupted earlier run left behind.
		globalSetup: ['../scripts/testTempGlobalSetup.ts'],
	},
});
