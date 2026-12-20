/**
 * Builds the module's stylesheet: src/dsl-components/style.css in app-module-task.
 *
 *   npm run css --workspace=packages/dsl-lib-task
 *
 * `app-core-cli package` copies that file as built (it runs no CSS tool), so this must run first.
 * The file is generated and gitignored.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import autoprefixer from 'autoprefixer';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import baseTailwind from '../tailwind.config.js';
import { MODULE_STYLE_CSS, MODULE_VIEWS_DIR, LIB_CSS, SRC_DIR } from './paths.js';

const toGlob = (p: string): string => p.replaceAll('\\', '/');

/**
 * The stylesheet of the library: the utilities its components (and the module's YAML) use. The shell scans only its
 * own sources and dsl-ui, so none of these classes would exist there. No preflight (the shell has it).
 */
export async function buildCss(outfile: string = MODULE_STYLE_CSS): Promise<void> {
	const source = fs.readFileSync(LIB_CSS, 'utf8');

	const config = {
		...baseTailwind,
		content: [
			toGlob(path.join(SRC_DIR, '**', '*.{ts,tsx}')),
			`!${toGlob(path.join(SRC_DIR, '**', '*.{test,stories}.{ts,tsx}'))}`,
			// The generated entries hold no component markup, only wrappers.
			`!${toGlob(path.join(SRC_DIR, 'generated', '**'))}`,
			toGlob(path.join(MODULE_VIEWS_DIR, '*.yaml')),
		],
	};
	const result = await postcss([tailwindcss(config), autoprefixer]).process(source, { from: LIB_CSS, to: outfile });
	fs.mkdirSync(path.dirname(outfile), { recursive: true });
	fs.writeFileSync(outfile, result.css);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
	await buildCss();
	process.stdout.write(`built ${path.relative(process.cwd(), MODULE_STYLE_CSS)}\n`);
}
