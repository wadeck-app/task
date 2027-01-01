// A comment typed on the task page is the user's: scripts tell it apart by its author (coordinator, TASK-127).
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const page = fs.readFileSync(path.join(import.meta.dirname, '../../dsl-views/task-page.yaml'), 'utf8').replaceAll('\r\n', '\n');

describe('comments posted from the task page', () => {
	it('are sent with the author "user" by every composer', () => {
		const composers = page.split('$type: task:CommentComposer').slice(1);

		expect(composers.length).toBeGreaterThan(0);
		for (const composer of composers) expect(composer.split('params:')[0]).toContain('author: user');
	});
});
