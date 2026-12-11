import { defineConfig } from 'vitest/config';

// Static checks over the sources of all packages: no build needed, no package-specific setup.
// Run from the repository root: vitest run --root architecture
export default defineConfig({
	test: {
		// User order 2026-12-11: at most 4 test workers (a parallel run on the shared desktop slowed it). Set here, never by a CLI flag.
		maxWorkers: 4,
		environment: 'node',
		include: ['*.test.ts'],
		// Sweeps the temp dirs an interrupted earlier run left behind.
		globalSetup: ['../scripts/testTempGlobalSetup.ts'],
	},
});
