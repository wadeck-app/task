import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createBuiltinRegistry } from '../plugins/builtinPlugins.js';
import { buildAllowManifest, listAllowEntries, NO_ALLOW_ENTRY_MESSAGE } from './strategyAllowEntries.js';

let root: string;

beforeEach(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-service-open-'));
});

afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const machineConfig = (options: string): string =>
	`strategy:\n    type: remote\n    options:\n        transport:\n            type: machine\n            options:\n${options}`;

function target(configYml: string) {
	const configFile = path.join(root, 'config', 'config.yml');
	fs.mkdirSync(path.dirname(configFile), { recursive: true });
	fs.writeFileSync(configFile, configYml, 'utf8');
	return {
		storage: { dataDir: path.join(root, 'data'), configFiles: [configFile] },
		project: { id: 'b1b1b1b1', name: 'client', path: root },
		globalConfigDir: path.join(root, 'global'),
		env: {},
		registry: createBuiltinRegistry(),
	};
}

const PEER_SHOP = '                peer: thinkcentre\n                project: shop\n';

describe('listAllowEntries', () => {
	it('a machine transport gives ONE typed entry for its peer, with the admin command and the input declaration', () => {
		const report = listAllowEntries(target(machineConfig(PEER_SHOP)));

		expect(report.entries).toEqual([
			{
				peer: 'thinkcentre',
				shell: 'sh',
				text: 'task serve -p <p:name> --stdio',
				why: 'serve the remote project',
				stdin: { format: 'json', chars: ['utf8-text'], max: '64k' },
				adminCommand:
					'machine admin allow thinkcentre --shell sh --stdin json --stdin-chars utf8-text --stdin-max 64k -- "task serve -p <p:name> --stdio"',
			},
		]);
	});

	it('a project name holding a dot uses the (dot) template', () => {
		const report = listAllowEntries(
			target(machineConfig('                peer: thinkcentre\n                project: shop.v2\n'))
		);

		expect(report.entries[0]?.text).toBe('task serve -p <p:name(dot)> --stdio');
		expect(report.entries[0]?.adminCommand).toContain('-- "task serve -p <p:name(dot)> --stdio"');
	});

	it('the shell option of the transport is the shell of the entry and of the admin command', () => {
		const report = listAllowEntries(target(machineConfig(`${PEER_SHOP}                shell: bash\n`)));

		expect(report.entries[0]?.shell).toBe('bash');
		expect(report.entries[0]?.adminCommand).toContain('--shell bash');
	});

	it('an unresolved peer is the same config error as strategy show, naming the key', () => {
		expect(() => listAllowEntries(target(machineConfig('                project: shop\n')))).toThrow(/peer/);
	});

	it('another transport (plain http) and a local strategy need no entry', () => {
		const http = listAllowEntries(
			target(
				'strategy:\n    type: remote\n    options:\n        transport:\n            type: plain-http\n            options:\n                url: http://127.0.0.1:4891\n                tokenEnv: TASK_REMOTE_TOKEN\n'
			)
		);
		const local = listAllowEntries(target('statuses: [open, done]\n'));

		expect(http.entries).toEqual([]);
		expect(http.transport).toBe('plugins.plain-http.default');
		expect(local.entries).toEqual([]);
		expect(local.type).toBe('local');
		expect(NO_ALLOW_ENTRY_MESSAGE).toBe("this project's strategy needs no machine allow entry");
	});
});

describe('buildAllowManifest (the format of machine, version 1)', () => {
	let entry: ReturnType<typeof listAllowEntries>['entries'];
	beforeEach(() => {
		entry = listAllowEntries(target(machineConfig(PEER_SHOP))).entries;
	});

	it('is exactly the strict v1 document, with no peer and no admin command', () => {
		expect(buildAllowManifest(entry, '2026.12.06-001')).toEqual({
			v: 1,
			name: 'task remote',
			tool: 'task 2026.12.06-001',
			entries: [
				{
					id: 'task-serve',
					shell: 'sh',
					text: 'task serve -p <p:name> --stdio',
					why: 'serve the remote project',
					for: 'permanent',
					stdin: { format: 'json', chars: ['utf8-text'], max: '64k' },
				},
			],
		});
	});

	it('is the same for every peer, and one entry per (shell, text)', () => {
		const other = entry.map(item => ({ ...item, peer: 'mac-m2' }));

		expect(buildAllowManifest([...entry, ...other], 'v')).toEqual(buildAllowManifest(entry, 'v'));
		expect(buildAllowManifest([], 'v').entries).toEqual([]);
	});
});
