import { join } from 'node:path';

/** The command shared-updater runs through a shell after an install: both paths quoted (the default Windows Node folder has a space). */
export function selfCheckCommand(node: string, npmRoot: string, packageName: string): string {
	return `"${node}" "${join(npmRoot, packageName, 'task.cjs')}" cli self-check`;
}
