import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
	LEFTOVER_PLATFORM_PACKAGES,
	findLeftoverPlatformPackages,
	leftoverPlatformPackageCheck,
	leftoverPlatformPackageWarnings,
} from './leftoverPlatformPackage.js';

const errno = (code: string, message = code): Error => Object.assign(new Error(message), { code });

describe('findLeftoverPlatformPackages (fake stat)', () => {
	const scope = path.join('/g', 'node_modules', '@wadeck-app');

	it('finds nothing next to a single-package install', () => {
		const stat = (): never => {
			throw errno('ENOENT');
		};
		expect(findLeftoverPlatformPackages(scope, stat)).toEqual({ found: [], problems: [] });
	});

	it('finds an old platform package installed on its own, with its path', () => {
		const present = new Set([path.join(scope, 'task-cli-darwin-arm64')]);
		const stat = (target: string): unknown => {
			if (present.has(target)) return {};
			throw errno('ENOENT');
		};
		expect(findLeftoverPlatformPackages(scope, stat).found).toEqual([
			{ name: '@wadeck-app/task-cli-darwin-arm64', path: path.join(scope, 'task-cli-darwin-arm64') },
		]);
	});

	it('looks at every platform the old releases shipped', () => {
		expect(findLeftoverPlatformPackages(scope, () => ({})).found.map(item => item.name)).toEqual([
			'@wadeck-app/task-cli-win32-x64',
			'@wadeck-app/task-cli-darwin-arm64',
			'@wadeck-app/task-cli-linux-x64',
		]);
		expect(LEFTOVER_PLATFORM_PACKAGES).toHaveLength(3);
	});

	it('treats a missing parent (ENOTDIR) as nothing found', () => {
		const stat = (): never => {
			throw errno('ENOTDIR');
		};
		expect(findLeftoverPlatformPackages(scope, stat)).toEqual({ found: [], problems: [] });
	});

	it('reports a folder that cannot be looked at as a problem, never a crash, and goes on with the others', () => {
		const stat = (target: string): unknown => {
			if (target.endsWith('task-cli-darwin-arm64')) throw errno('EACCES', 'EACCES: permission denied');
			if (target.endsWith('task-cli-linux-x64')) return {};
			throw errno('ENOENT');
		};
		const scan = findLeftoverPlatformPackages(scope, stat);
		expect(scan.found.map(item => item.name)).toEqual(['@wadeck-app/task-cli-linux-x64']);
		expect(scan.problems).toEqual([
			{
				name: '@wadeck-app/task-cli-darwin-arm64',
				path: path.join(scope, 'task-cli-darwin-arm64'),
				reason: 'EACCES: permission denied',
			},
		]);
	});
});

describe('leftoverPlatformPackageWarnings', () => {
	it('names the package, its path and the exact command that removes it', () => {
		const [line] = leftoverPlatformPackageWarnings({
			found: [{ name: '@wadeck-app/task-cli-darwin-arm64', path: '/g/x' }],
			problems: [],
		});
		expect(line).toContain('@wadeck-app/task-cli-darwin-arm64 is still installed at /g/x');
		expect(line).toContain('Fix: npm uninstall -g @wadeck-app/task-cli-darwin-arm64');
	});

	it('names the folder, the reason and a fix for a folder that could not be read', () => {
		const [line] = leftoverPlatformPackageWarnings({
			found: [],
			problems: [{ name: '@wadeck-app/task-cli-win32-x64', path: '/g/y', reason: 'EACCES: permission denied' }],
		});
		expect(line).toContain('could not look for the old package @wadeck-app/task-cli-win32-x64 at /g/y');
		expect(line).toContain('EACCES: permission denied');
		expect(line).toContain('Fix:');
	});

	it('says nothing when there is nothing', () => {
		expect(leftoverPlatformPackageWarnings({ found: [], problems: [] })).toEqual([]);
	});
});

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

	it.each(LEFTOVER_PLATFORM_PACKAGES)('warns about %s and deletes nothing', base => {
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

	it('an unreadable folder is a visible warning with the reason, the check stays ok', () => {
		const result = leftoverPlatformPackageCheck(bundlePath, {
			stat: target => {
				if (target.endsWith('task-cli-win32-x64')) throw errno('EACCES', 'EACCES: permission denied');
				throw errno('ENOENT');
			},
			write,
		});
		expect(result.ok).toBe(true);
		expect(lines).toHaveLength(1);
		expect(lines[0]).toContain('could not look for the old package @wadeck-app/task-cli-win32-x64');
		expect(lines[0]).toContain('EACCES: permission denied');
	});
});
