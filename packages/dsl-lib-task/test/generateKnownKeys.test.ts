import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateKnownKeys } from '../scripts/generate-known-keys.js';
import { LIB_KNOWN_KEYS } from '../scripts/paths.js';

describe('the generated known-keys manifest', () => {
	it('is what the generator produces now (run "npm run known-keys --workspace=packages/dsl-lib-task" if not)', () => {
		expect(
			fs.existsSync(LIB_KNOWN_KEYS),
			`${LIB_KNOWN_KEYS} is missing: run "npm run known-keys --workspace=packages/dsl-lib-task"`
		).toBe(true);
		expect(fs.readFileSync(LIB_KNOWN_KEYS, 'utf8').replace(/\r\n/g, '\n')).toBe(generateKnownKeys());
	}, 240_000);
});
