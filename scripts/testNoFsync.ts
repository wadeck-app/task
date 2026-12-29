// Test-only vitest setup: makes fsync a no-op in the test worker. Every task file, index and registry write ends with an fsync
// (project-sdk writeFileAtomic), which on Windows costs several ms each and buys nothing for a throwaway temp dir: no test
// survives a power cut. Unreachable in production: outside every package `src` (tsc rootDir, esbuild entries), loaded only by
// the `setupFiles` of vitest configs, and it patches the test process only (spawned CLIs keep the real fsync).
import { createRequire, syncBuiltinESMExports } from 'node:module';

const cjsFs = createRequire(import.meta.url)('node:fs') as typeof import('node:fs');
cjsFs.fsyncSync = () => {};
syncBuiltinESMExports();
