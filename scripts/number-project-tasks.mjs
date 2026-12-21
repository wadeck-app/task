// ONE-OFF, BY HAND (not a maintained `task` command): gives the tasks of a LOCAL project their project numbers (the n of KEY-n), in
// creation order (createdAt, then id), by `numberProjectTasks` of task-core. Idempotent: a numbered project has nothing to number.
//
//   npm run build
//   node scripts/number-project-tasks.mjs <project ref>             # dry run (default): prints the plan, writes nothing
//   node scripts/number-project-tasks.mjs <project ref> --apply     # writes the numbers (task files and task-index.json)
//
// <project ref> is a name, an alias or an id (prefix >= 4) of the shared project registry, never a path.
// Refuses, with the fix: a project without key (set it in the registry first), a project whose storage is not local (github and gitlab
// numbers are the provider's), an unknown project. Update every install of task before applying: an older build ignores the counter.
// The data is rewritten (revisions of the task files change once); keep a copy of the project data folder if it matters.
// Exit codes: 0 done or nothing to number, 1 the project cannot be numbered or the run failed, 2 wrong usage.
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { writeFileAtomic } from '@wadeck-app/project-sdk';

const TITLE_MAX = 60;
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const refs = args.filter(arg => !arg.startsWith('--'));
const unknown = args.filter(arg => arg.startsWith('--') && arg !== '--apply' && arg !== '--dry-run');

function usage(message) {
	console.error(`number-project-tasks: ${message}`);
	console.error('Usage: node scripts/number-project-tasks.mjs <project ref> [--dry-run | --apply]');
	process.exit(2);
}

if (unknown.length > 0) usage(`unknown option ${unknown.join(', ')}.`);
if (apply && args.includes('--dry-run')) usage('--apply and --dry-run exclude each other.');
if (refs.length !== 1) usage('give exactly one project (name, alias or id).');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = async relative => {
	try {
		return await import(pathToFileURL(path.join(root, relative)).href);
	} catch (error) {
		console.error(`number-project-tasks: cannot load ${relative} (${error.message}). Run "npm run build" first.`);
		process.exit(1);
	}
};
const core = await load('packages/task-core/dist/index.js');
const service = await load('packages/task-service/dist/index.js');

function fail(message) {
	console.error(`number-project-tasks: ${message}`);
	process.exit(1);
}

const truncate = text => {
	const line = text.replace(/\s+/g, ' ').trim();
	return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1)}...` : line;
};

let ctx;
try {
	const resolved = service.resolveProjectReference(refs[0]);
	if (resolved.key === undefined) {
		fail(
			`project "${resolved.name}" has no key, so there is no KEY-n to number for. Set its key in the project registry (project CLI), then run this again.`
		);
	}
	ctx = service.openResolvedProject(resolved);
	if (ctx.store.kind !== 'local') {
		fail(
			`project "${resolved.name}" is stored on "${ctx.store.kind}": only a local project is numbered here (a github / gitlab task is KEY-<issue number> already, remote and migrating projects are not numbered).`
		);
	}
	const tasksDir = service.tasksDirOf(ctx.storage);
	const options = { writeFile: writeFileAtomic };
	const plan = core.planProjectNumbering(tasksDir, options);
	const label = `${resolved.name} (${resolved.key}, ${resolved.id})`;

	if (plan.rows.length === 0) {
		console.log(`${label}: nothing to number (${plan.total} task(s), all numbered).`);
	} else {
		console.log(
			`${label}: ${plan.rows.length} task(s) to number, ${plan.alreadyNumbered} already numbered, ${plan.total} in all.`
		);
		for (const row of plan.rows) {
			console.log(
				`  ${resolved.key}-${row.number}  ${row.id.slice(0, 8)}  ${row.createdAt}  ${truncate(row.title)}`
			);
		}
		if (apply) {
			const numbered = core.numberProjectTasks(tasksDir, options);
			console.log(`numbered ${numbered} task(s).`);
		} else {
			console.log('dry run: nothing written. Add --apply to write this numbering.');
		}
	}
} catch (error) {
	const description = service.describeError(error);
	console.error(`number-project-tasks: ${description.message}`);
	if (description.hint !== undefined) console.error(`  ${description.hint}`);
	process.exit(1);
} finally {
	await ctx?.dispose?.();
}
