// Before task-cli became ONE JavaScript package (2026-11-29) it came with a platform package holding a Go executable (`task.exe` / `task`),
// unsigned: a company MDM flags it. An update of the main package does not remove a platform package installed on its own (a top-level
// `@wadeck-app/task-cli-<platform>` of an older global install), so `task cli self-check` says so and gives the command that removes it.
// Nothing is ever deleted here, and nothing is run: the folders are looked at with an injected `stat`.
import * as path from 'node:path';

/** The platform packages the old releases shipped (the supported platforms of the shim). */
export const LEFTOVER_PLATFORM_PACKAGES = [
	'task-cli-win32-x64',
	'task-cli-darwin-arm64',
	'task-cli-linux-x64',
] as const;

export interface LeftoverPlatformPackage {
	/** The package name, e.g. `@wadeck-app/task-cli-darwin-arm64`. */
	name: string;
	path: string;
}

/** A folder that could not be looked at: said, never a crash and never silent. */
export interface LeftoverLookupProblem {
	name: string;
	path: string;
	reason: string;
}

export interface LeftoverScan {
	found: LeftoverPlatformPackage[];
	problems: LeftoverLookupProblem[];
}

/** `fs.statSync`-shaped: returns when the path exists, throws (with a `code`) when it does not or cannot be read. */
export type StatFn = (target: string) => unknown;

/**
 * The old platform packages installed next to this package (`<node_modules>/@wadeck-app/task-cli`): `scopeDir` is
 * `<node_modules>/@wadeck-app`. A missing folder (ENOENT, ENOTDIR) is the normal case and says nothing; any other failure is a problem.
 */
export function findLeftoverPlatformPackages(scopeDir: string, stat: StatFn): LeftoverScan {
	const scan: LeftoverScan = { found: [], problems: [] };
	for (const base of LEFTOVER_PLATFORM_PACKAGES) {
		const name = `@wadeck-app/${base}`;
		const target = path.join(scopeDir, base);
		try {
			stat(target);
			scan.found.push({ name, path: target });
		} catch (error) {
			const code = (error as NodeJS.ErrnoException | undefined)?.code;
			if (code === 'ENOENT' || code === 'ENOTDIR') continue;
			scan.problems.push({ name, path: target, reason: error instanceof Error ? error.message : String(error) });
		}
	}
	return scan;
}

/**
 * The self-check line: always `ok` (a leftover is a warning, the exit code stays), the warnings go to `write` one per line.
 * `bundlePath` is `<node_modules>/@wadeck-app/task-cli/task.cjs`, the scope folder is two levels up.
 */
export function leftoverPlatformPackageCheck(
	bundlePath: string,
	deps: { stat: StatFn; write: (line: string) => void }
): { name: string; ok: boolean; detail: string } {
	const scan = findLeftoverPlatformPackages(path.dirname(path.dirname(bundlePath)), deps.stat);
	for (const line of leftoverPlatformPackageWarnings(scan)) deps.write(`[warn] platform package - ${line}\n`);
	const count = scan.found.length + scan.problems.length;
	return {
		name: 'Old platform package',
		ok: true,
		detail: count === 0 ? 'no old platform package installed' : `${count} to look at (see the warning above)`,
	};
}

/** The warning lines: one per package found, each with the exact command that removes it, then one per folder that could not be read. */
export function leftoverPlatformPackageWarnings(scan: LeftoverScan): string[] {
	return [
		...scan.found.map(
			item =>
				`${item.name} is still installed at ${item.path}: it holds the old unsigned task executable, which task no longer uses and a company MDM can flag. Fix: npm uninstall -g ${item.name}`
		),
		...scan.problems.map(
			item =>
				`could not look for the old package ${item.name} at ${item.path}: ${item.reason}. Fix: check the permissions of that folder, then run: task cli self-check`
		),
	];
}
