// Before task-cli became ONE JavaScript package (2026-11-29) it came with a platform package holding a Go executable (`task.exe` / `task`),
// unsigned: a company MDM flags it. An update of the main package does not remove a platform package installed on its own (a top-level
// `@wadeck-app/task-cli-<platform>` of an older global install), so `task cli self-check` says so and gives the command that removes it.
// The scan and the warning texts are the shared ones (`@wadeck-app/shared-cli`); nothing is ever deleted here and nothing is run.
import * as path from 'node:path';

import {
	leftoverPlatformPackageWarnings,
	nestedScopeDir,
	scanLeftoverPlatformPackages,
	unreadableLeftoverWarnings,
} from '@wadeck-app/shared-cli';
import type { LeftoverProbe } from '@wadeck-app/shared-cli';

/** The platforms the old releases shipped (the supported platforms of the shim); task never shipped darwin-x64. */
const LEFTOVER_PLATFORMS = ['win32-x64', 'darwin-arm64', 'linux-x64'] as const;

/** `fs.statSync`-shaped: returns when the path exists, throws (with a `code`) when it does not or cannot be read. */
export type StatFn = (target: string) => unknown;

const probeOf =
	(stat: StatFn): LeftoverProbe =>
	target => {
		try {
			stat(target);
			return 'present';
		} catch (error) {
			const code = (error as NodeJS.ErrnoException | undefined)?.code;
			if (code === 'ENOENT' || code === 'ENOTDIR') return 'absent';
			return { unreadable: error instanceof Error ? error.message : String(error) };
		}
	};

/**
 * The self-check line: always `ok` (a leftover is a warning, the exit code stays), the warnings go to `write` one per line.
 * `bundlePath` is `<node_modules>/@wadeck-app/task-cli/task.cjs`, the scope folder is two levels up.
 */
export function leftoverPlatformPackageCheck(
	bundlePath: string,
	deps: { stat: StatFn; write: (line: string) => void }
): { name: string; ok: boolean; detail: string } {
	const packageDir = path.dirname(bundlePath);
	// the folder next to the package and the one nested inside it (an old install kept the platform packages in either)
	const scan = scanLeftoverPlatformPackages([path.dirname(packageDir), nestedScopeDir(packageDir)], {
		cliName: 'task-cli',
		platforms: LEFTOVER_PLATFORMS,
		probe: probeOf(deps.stat),
	});
	for (const line of [
		...leftoverPlatformPackageWarnings(scan.found, 'task'),
		...unreadableLeftoverWarnings(scan.unreadable),
	]) {
		deps.write(`[warn] platform package - ${line}\n`);
	}
	const count = scan.found.length + scan.unreadable.length;
	return {
		name: 'Old platform package',
		ok: true,
		detail: count === 0 ? 'no old platform package installed' : `${count} to look at (see the warning above)`,
	};
}
