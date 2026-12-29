import { build } from 'esbuild';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { removeTree } from '../../scripts/testTemp.ts';
import { CLI_BUNDLE_VAR } from './src/tests/cliBundle.ts';

/** Bundles the CLI from source (task-core and task-service too, never a stale dist/) for the subprocess tests. */
export default async function setup(): Promise<() => void> {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-cli-testbundle-'));
	const outfile = path.join(dir, 'task.cjs');
	const source = (file: string): string => path.resolve(import.meta.dirname, '..', file);
	await build({
		entryPoints: [source('task-cli/src/TaskIndex.ts')],
		bundle: true,
		platform: 'node',
		target: 'node24',
		format: 'cjs',
		outfile,
		supported: { 'top-level-await': false },
		alias: {
			'@wadeck-app/task-core': source('task-core/src/index.ts'),
			'@wadeck-app/task-service': source('task-service/src/index.ts'),
		},
		define: { 'import.meta.url': '__importMetaUrl', __TASK_CLI_VERSION__: '"0.0.0-local"' },
		banner: { js: `const __importMetaUrl = require('node:url').pathToFileURL(__filename).href;` },
		logLevel: 'warning',
	});
	process.env[CLI_BUNDLE_VAR] = outfile;
	return () => removeTree(dir);
}
