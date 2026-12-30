import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { selfCheckCommand } from './selfCheckCommand.js';

let dir: string | undefined;
afterEach(() => {
	if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
});

describe('selfCheckCommand', () => {
	// shared-updater runs it through a shell: a folder with a space must not cut the command, or the update rolls back.
	it('runs from a folder whose path has a space', () => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-selfcheck-'));
		const root = path.join(dir, 'global modules');
		fs.mkdirSync(path.join(root, 'pkg'), { recursive: true });
		fs.writeFileSync(path.join(root, 'pkg', 'task.cjs'), 'process.stdout.write(process.argv.slice(2).join(" "))');
		expect(execSync(selfCheckCommand(process.execPath, root, 'pkg'), { encoding: 'utf8' })).toBe('cli self-check');
	});
});
