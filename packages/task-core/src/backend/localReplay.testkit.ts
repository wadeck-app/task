// The local storage as the replay contract opens it.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type { ReplayFixture } from '../contract/replayContract.js';
import { TaskStore } from '../store/TaskStore.js';
import { LocalFileBackend } from './LocalFileBackend.js';

export function localReplayFixture(): ReplayFixture {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-backend-contract-'));
	const data = path.join(root, 'data');
	const tasksDir = path.join(data, 'tasks');
	// A numbered project, so a replayed create also has to keep the number and the counter.
	new TaskStore(tasksDir).ensureNumbered();
	return {
		open: onDiskWrite => new LocalFileBackend(new TaskStore(tasksDir, { onDiskWrite })),
		snapshot: () => {
			const files = fs.readdirSync(data, { recursive: true, encoding: 'utf8' }).sort();
			const state: Record<string, unknown> = {};
			for (const file of files) {
				const full = path.join(data, file);
				if (file === '.write-lock' || fs.statSync(full).isDirectory()) continue;
				const content = fs.readFileSync(full, 'utf8');
				state[file.replace(/\\/g, '/')] = file.endsWith('.json') ? (JSON.parse(content) as unknown) : content;
			}
			return state;
		},
		dispose: () => fs.rmSync(root, { recursive: true, force: true }),
	};
}
