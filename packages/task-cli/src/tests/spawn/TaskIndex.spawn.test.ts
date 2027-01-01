/**
 * Subprocess integration test for `task cli self-check`.
 *
 * Verifies that stdout contains [ok] lines when the CLI entry point is spawned
 * as a child process with stdio: 'pipe'. This guards against regressions where
 * output is swallowed (e.g. when a GUI-subsystem launcher redirects node's stdio to NUL; task no longer builds one).
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createIsolatedCliEnv, type IsolatedCliEnv, spawnIsolated } from '../../release/isolatedCliEnv.js';
import { cliBundle } from '../cliBundle.js';

// The spawned CLI is the test bundle (a dev version): it must see a throwaway config dir, HOME and npm, never the real ones.
let iso: IsolatedCliEnv | undefined;
afterEach(() => {
	iso?.cleanup();
	iso = undefined;
});

describe('task cli self-check (subprocess)', () => {
	it('prints [ok] lines to stdout when spawned directly via node', () => {
		iso = createIsolatedCliEnv({ extra: { CLI_SELF_CHECK_QUIET: '0' } });
		const result = spawnIsolated(cliBundle(), ['cli', 'self-check'], iso);

		const combined = result.stdout + result.stderr;

		expect(
			result.status,
			`cli self-check exited with code ${String(result.status)}.\nstdout: ${result.stdout}\nstderr: ${result.stderr}`
		).toBe(0);
		expect(
			combined,
			`Expected [ok] lines in output.\nstdout: ${result.stdout}\nstderr: ${result.stderr}`
		).toContain('[ok]');
	});

	it('exits 0 when all checks pass', () => {
		iso = createIsolatedCliEnv({ extra: { CLI_SELF_CHECK_QUIET: '1' } });
		const result = spawnIsolated(cliBundle(), ['cli', 'self-check'], iso);

		expect(
			result.status,
			`cli self-check exited non-zero.\nstdout: ${result.stdout}\nstderr: ${result.stderr}`
		).toBe(0);
	});
});
