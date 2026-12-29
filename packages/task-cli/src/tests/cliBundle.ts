// The CLI the subprocess tests run: task.cjs bundled ONCE per run (vitest.globalSetup.ts). Spawning the TypeScript entry through
// tsx cost seconds per process on Windows (every source file read and transpiled again); the bundle starts at once and is
// what ships.
export const CLI_BUNDLE_VAR = 'TASK_TEST_CLI_BUNDLE';

export function cliBundle(): string {
	const bundle = process.env[CLI_BUNDLE_VAR];
	if (bundle === undefined || bundle === '') {
		throw new Error(
			`${CLI_BUNDLE_VAR} is not set: the vitest globalSetup of packages/task-cli (vitest.globalSetup.ts) builds the CLI under test. Run the test with vitest and the task-cli config.`
		);
	}
	return bundle;
}
