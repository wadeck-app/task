// The scan itself and the warning texts belong to `@wadeck-app/shared-cli` (tested there); these tests pin what task adds: the three
// platforms the old releases shipped, the folder two levels above the bundle, the `stat` adapter, and a check that never fails.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { leftoverPlatformPackageCheck } from './leftoverPlatformPackage.js';

const errno = (code: string, message = code): Error => Object.assign(new Error(message), { code });
const OLD_PACKAGES = ['task-cli-win32-x64', 'task-cli-darwin-arm64', 'task-cli-linux-x64'] as const;

describe('leftoverPlatformPackageCheck (real folders)', () => {
	let root: string;
	let bundlePath: string;
	let scope: string;
	const lines: string[] = [];
	const write = (line: string): void => {
		lines.push(line);
	};

	beforeEach(() => {
		lines.length = 0;
		root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-cli-leftover-'));
		scope = path.join(root, 'node_modules', '@wadeck-app');
		fs.mkdirSync(path.join(scope, 'task-cli'), { recursive: true });
		bundlePath = path.join(scope, 'task-cli', 'task.cjs');
	});
	afterEach(() => {
		fs.rmSync(root, { recursive: true, force: true });
	});

	it('is ok and silent when no old platform package is installed', () => {
		const result = leftoverPlatformPackageCheck(bundlePath, { stat: target => fs.statSync(target), write });
		expect(result).toEqual({ name: 'Old platform package', ok: true, detail: 'no old platform package installed' });
		expect(lines).toEqual([]);
	});

	it.each(OLD_PACKAGES)('warns about %s and deletes nothing', base => {
		fs.mkdirSync(path.join(scope, base));
		fs.writeFileSync(path.join(scope, base, 'task.exe'), 'x');

		const result = leftoverPlatformPackageCheck(bundlePath, { stat: target => fs.statSync(target), write });

		expect(result.ok).toBe(true);
		expect(result.detail).toContain('1 to look at');
		expect(lines).toHaveLength(1);
		expect(lines[0]).toContain(
			`[warn] platform package - @wadeck-app/${base} is still installed at ${path.join(scope, base)}`
		);
		expect(lines[0]).toContain(`Fix: npm uninstall -g @wadeck-app/${base}`);
		expect(fs.existsSync(path.join(scope, base, 'task.exe'))).toBe(true);
	});

	it('looks for no darwin-x64 package: task never shipped one', () => {
		const looked: string[] = [];
		leftoverPlatformPackageCheck(bundlePath, {
			stat: target => {
				looked.push(path.basename(target));
				throw errno('ENOENT');
			},
			write,
		});
		expect([...new Set(looked)]).toEqual([...OLD_PACKAGES]);
	});

	it('also finds a platform package nested inside the task-cli package folder', () => {
		const nested = path.join(scope, 'task-cli', 'node_modules', '@wadeck-app', 'task-cli-linux-x64');
		fs.mkdirSync(nested, { recursive: true });

		const result = leftoverPlatformPackageCheck(bundlePath, { stat: target => fs.statSync(target), write });

		expect(result.detail).toContain('1 to look at');
		expect(lines).toHaveLength(1);
		expect(lines[0]).toContain(`is still installed at ${nested}`);
	});

	it('warns once per package when several are installed', () => {
		fs.mkdirSync(path.join(scope, 'task-cli-win32-x64'));
		fs.mkdirSync(path.join(scope, 'task-cli-linux-x64'));

		const result = leftoverPlatformPackageCheck(bundlePath, { stat: target => fs.statSync(target), write });

		expect(result.detail).toContain('2 to look at');
		expect(lines).toHaveLength(2);
	});

	it('a scope folder that does not exist (a dev checkout) is no warning and no crash', () => {
		const result = leftoverPlatformPackageCheck(path.join(root, 'nowhere', 'dist', 'task.cjs'), {
			stat: target => fs.statSync(target),
			write,
		});
		expect(result.ok).toBe(true);
		expect(lines).toEqual([]);
	});

	it('an unreadable folder is a visible warning with the reason and a fix, the check stays ok', () => {
		const result = leftoverPlatformPackageCheck(bundlePath, {
			stat: target => {
				if (target === path.join(scope, 'task-cli-win32-x64')) throw errno('EACCES', 'EACCES: permission denied');
				throw errno('ENOENT');
			},
			write,
		});
		expect(result.ok).toBe(true);
		expect(result.detail).toContain('1 to look at');
		expect(lines).toHaveLength(1);
		expect(lines[0]).toContain(`could not check ${path.join(scope, 'task-cli-win32-x64')}`);
		expect(lines[0]).toContain('EACCES: permission denied');
		expect(lines[0]).toContain('Fix:');
	});
});
