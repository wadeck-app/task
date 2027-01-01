import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { readSourceVersion } from './TaskCliCommand.js';

describe('readSourceVersion from the sources (the fallback without bundle constant)', () => {
	it('reads the version of task-cli package.json', () => {
		const manifest = join(import.meta.dirname, '..', '..', '..', 'package.json');

		expect(readSourceVersion()).toBe((JSON.parse(readFileSync(manifest, 'utf8')) as { version: string }).version);
	});
});
