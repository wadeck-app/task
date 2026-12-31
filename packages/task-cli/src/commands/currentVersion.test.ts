import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { getCurrentTaskVersion } from './TaskCliCommand.js';

describe('getCurrentTaskVersion from the sources (no bundle constant)', () => {
	it('reads the version of task-cli package.json', () => {
		const manifest = join(import.meta.dirname, '..', '..', 'package.json');

		expect(getCurrentTaskVersion()).toBe((JSON.parse(readFileSync(manifest, 'utf8')) as { version: string }).version);
	});
});
