/**
 * Generates src/generated/known-keys.json: what `app-core-cli check` reads to judge the `task:<Name>` nodes of the
 * views (known keys, allowed children, category, tags, contexts and the components each one renders).
 *
 *   npm run known-keys --workspace=packages/dsl-lib-task
 *
 * Same scan as the entries (src/components/<domain>/forks). Committed; test/generateKnownKeys.test.ts fails when stale.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateKnownKeysManifest } from '@wadeck-app/dsl-renderer/build/entriesGenerator';
import { BUSINESS_DIR, COMPONENT_DIRS, COMPONENTS_DIR, LIB_KNOWN_KEYS } from './paths.js';

/** The content of src/generated/known-keys.json, nothing written. */
export function generateKnownKeys(): string {
	if (!fs.existsSync(COMPONENTS_DIR)) {
		throw new Error(`generate-known-keys: no components directory at ${COMPONENTS_DIR}.`);
	}
	return `${JSON.stringify(generateKnownKeysManifest([...COMPONENT_DIRS, BUSINESS_DIR]), null, '\t')}\n`;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
	fs.mkdirSync(path.dirname(LIB_KNOWN_KEYS), { recursive: true });
	fs.writeFileSync(LIB_KNOWN_KEYS, generateKnownKeys(), 'utf8');
	process.stdout.write(`generated ${path.relative(process.cwd(), LIB_KNOWN_KEYS)}\n`);
}
