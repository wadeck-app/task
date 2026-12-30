import { join } from 'node:path';

/** The command shared-updater runs through a shell after an install: both paths quoted (`C:\Program Files\nodejs`). */
export function selfCheckCommand(node: string, npmRoot: string, packageName: string): string {
	return `"${node}" "${join(npmRoot, packageName, 'task.cjs')}" cli self-check`;
}
