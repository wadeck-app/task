// What makes a redelivery end like one delivery: for the message being handled, the reads made before its first write, then its
// events and answer. One file, dropped when the next message arrives (the queue is serial: a new id proves the previous one ended).
// Not a trace of operations.
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { RecordedReads, TaskEvent } from '@wadeck-app/task-service';

export type TransientRecord = { digest: string } & (
	| { phase: 'applying'; reads: RecordedReads }
	| { phase: 'applied'; events: TaskEvent[]; note: string }
);

export class TransientStore {
	private readonly dir: string;

	constructor(configDir: string) {
		this.dir = path.join(configDir, 'actor');
	}

	private file(id: string): string {
		return path.join(this.dir, `${id}.json`);
	}

	/** Removes the records of every other message. */
	keepOnly(id: string): void {
		if (!fs.existsSync(this.dir)) return;
		for (const name of fs.readdirSync(this.dir)) {
			if (name !== `${id}.json`) fs.rmSync(path.join(this.dir, name), { force: true });
		}
	}

	load(id: string): TransientRecord | undefined {
		let text: string;
		try {
			text = fs.readFileSync(this.file(id), 'utf8');
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
			throw error;
		}
		try {
			return JSON.parse(text) as TransientRecord;
		} catch {
			throw new Error(
				`the record of this message is damaged: ${this.file(id)}. Check the task, then delete the file and retry the message.`
			);
		}
	}

	/** Written whole or not at all, readable by the owner only (it holds task text). */
	save(id: string, record: TransientRecord): void {
		fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
		const temporary = `${this.file(id)}.tmp`;
		fs.writeFileSync(temporary, JSON.stringify(record), { mode: 0o600 });
		fs.renameSync(temporary, this.file(id));
	}

	remove(id: string): void {
		fs.rmSync(this.file(id), { force: true });
	}
}
