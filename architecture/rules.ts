// Dependency-direction rules of the task packages, checked by architecture.test.ts.
//
//   task-core  <-  task-service  <-  task-cli
//                              \<-  app-module-task  ->  dsl-lib-task (browser components, loaded by src/dsl-components)
//
// The two adapters (task-cli, app-module-task) never know each other; task-service is caller-agnostic. dsl-lib-task is
// browser code (React, DOM): it knows no storage, no service, no backend and no Node API; data reaches it through props.

export type PackageName = 'task-core' | 'task-service' | 'task-cli' | 'app-module-task' | 'dsl-lib-task';

export interface Violation {
	file: string;
	rule: string;
	detail: string;
}

interface PackageRule {
	/** Import specifiers this package must never use (matched against the module specifier). */
	forbiddenImports: { pattern: RegExp; why: string }[];
	/**
	 * When set, a non-test source may import ONLY a relative path or a specifier matching one of these (tests may
	 * import anything not forbidden above: Testing Library, vitest, node:).
	 */
	allowedImports?: { patterns: RegExp[]; why: string };
	/** Patterns forbidden in the non-test source text of this package. */
	forbiddenSource: { pattern: RegExp; why: string }[];
	/** Names that must never be imported (`import { Name } from ...`), in any file of the package, tests included. */
	forbiddenImportedNames?: { name: string; why: string }[];
	/**
	 * The non-test files that may import the Node file system API (repo-relative path -> why), any other non-test file
	 * importing `fs` is a violation. Tasks are read and written through the backend port, so a use case never
	 * touches a file; what is listed is logs, configuration, the updater and the test harnesses.
	 */
	fsAllowlist?: { files: Record<string, string>; why: string };
}

/** Specifier of a workspace package: its npm name, or the path of its folder (a relative import resolved from the repository root). */
function workspacePackage(folder: string, npmName: string): RegExp {
	// Package names hold only letters, digits, '-', '@' and '/': nothing to escape in a RegExp.
	return new RegExp(`^(${npmName}|@wadeck-app/${folder})(/|$)|(^|/)packages/${folder}(/|$)`);
}

const TASK_CLI = workspacePackage('task-cli', 'task-cli');
const APP_MODULE = workspacePackage('app-module-task', '@wadeck-app/app-module-task');
const TASK_SERVICE = workspacePackage('task-service', '@wadeck-app/task-service');
const TASK_CORE = workspacePackage('task-core', '@wadeck-app/task-core');
const DSL_LIB = workspacePackage('dsl-lib-task', '@wadeck-app/dsl-lib-task');
/**
 * What a browser component bundle may import besides its own files: React, the dsl packages the shell shares as
 * singletons (dsl-ui, dsl-renderer) and the icon set. Anything else is a decision, so it is added here on purpose.
 */
const BROWSER_LIB_IMPORT =
	/^(react|react-dom|@wadeck-app\/dsl-ui|@wadeck-app\/dsl-renderer|lucide-react)(\/[\w./-]+)?$/;
const SHARED_CLI = /^@wadeck-app\/shared-(cli|updater)(\/|$)/;
const APP_CORE = /^@wadeck-app\/app-core-(sdk|cli)(\/|$)/;
const HTTP_AND_CLI_LIBS = /^(fastify|express|koa|commander|yargs|inquirer|chalk)(\/|$)/;

/** Output and process control belong to the adapters: a use case returns data, it does not print or exit. */
const NO_CONSOLE_NO_EXIT = [
	{ pattern: /\bprocess\.exit\s*\(/, why: 'process.exit belongs to the CLI entry point' },
	{ pattern: /\bconsole\.\w+\s*\(/, why: 'console output belongs to the adapters' },
	{ pattern: /\bprocess\.argv\b/, why: 'argv parsing belongs to the CLI' },
];

/**
 * The shared project registry (@wadeck-app/project-sdk) is read through task-service only: one resolution rule
 * (`resolveProject`, `listKnownProjects`), one description of its typed errors (`describeError`), the same for both adapters.
 * Tests may use the SDK's mutations to build a registry fixture, so this is a source rule (non-test files), not an import rule.
 */
const NO_PROJECT_SDK_OUTSIDE_SERVICE = {
	pattern: /@wadeck-app\/project-sdk/,
	why: 'the shared project registry is read through task-service (resolveProject, listKnownProjects, describeError), not directly',
};

/**
 * Task keeps its project data and config in the shared project registry, never in the project folder: no source names `.task` as a
 * path segment (`'.task'`, `"/.task"`, `` `${dir}/.task` ``). The only spelling allowed is the global config dir default,
 * the home directory joined with `.task` (and the prose `~/.task`). Source rule: tests and comments are out of scope.
 */
const NO_PROJECT_DATA_DIR = {
	pattern: /(?<!\bhomedir\(\)\s*,\s*)(?:['"`]\.task(?:['"`/\\])|(?<!~)[/\\]\.task\b)/,
	why: 'project data and config live in the shared project registry: no source builds a `.task` path (only the global config dir default, the home directory joined with ".task")',
};

/**
 * Task never writes the project registry: it belongs to the project CLI. Source rule (non-test files; tests build registry
 * fixtures with the SDK mutations): no import of an SDK mutation.
 */
const NO_REGISTRY_WRITE = [
	{
		pattern:
			/import\s*(?:type\s*)?\{[^}]*\b(?:addProject|removeProject|renameProject|addAlias|removeAlias|setParent|setGit|addPath|removePath|movePath|setMain|withRegistryLock)\b[^}]*\}\s*from\s*['"]@wadeck-app\/project-sdk['"]/,
		why: 'task reads the shared project registry, it never writes it (project add / paths / remove belong to the project CLI)',
	},
];

/**
 * The synchronous TaskStore is the local backend's rules engine and stays inside task-core (step 0.6 of the storage design,
 * .claude/plans/2026-11-08_storage-strategies.md): every other package asks the backend (`createLocalBackend`,
 * `LocalFileBackend`, the `TaskBackend` port) and never names the store, tests included.
 */
const NO_TASK_STORE_OUTSIDE_CORE = [
	{
		name: 'TaskStore',
		why: 'tasks are reached through the async TaskBackend port (createLocalBackend for the local one); the synchronous TaskStore is internal to task-core',
	},
];

/**
 * No external code is loaded (design R11): a computed `import(...)` (a variable, a template, a call) is refused anywhere. A literal
 * specifier is a static dependency in disguise and stays allowed (`typeof import('x')`, a lazy `import('node:fs')`).
 */
const NO_COMPUTED_IMPORT = {
	pattern: /\bimport\s*\(\s*(?!['"])/,
	why: 'plugins are the built-ins registered statically: no import() of a computed specifier (no external code is loaded)',
};

const FS_WHY =
	'tasks are read and written through the TaskBackend port; a file that needs the Node file system API is listed here on purpose, with its reason';

export const PACKAGE_RULES: Record<PackageName, PackageRule> = {
	'task-core': {
		forbiddenImports: [
			{ pattern: TASK_SERVICE, why: 'storage must not depend on the use-case layer above it' },
			{ pattern: TASK_CLI, why: 'storage must not depend on an adapter' },
			{ pattern: APP_MODULE, why: 'storage must not depend on an adapter' },
			{ pattern: DSL_LIB, why: 'storage must not depend on browser components' },
		],
		forbiddenSource: [
			...NO_CONSOLE_NO_EXIT,
			NO_PROJECT_SDK_OUTSIDE_SERVICE,
			...NO_REGISTRY_WRITE,
			NO_PROJECT_DATA_DIR,
			NO_COMPUTED_IMPORT,
		],
		fsAllowlist: {
			why: FS_WHY,
			files: {
				'packages/task-core/src/store/TaskStore.ts': 'the local backend: task files and the index',
				'packages/task-core/src/config/TaskConfigLoader.ts': 'the global config file',
				'packages/task-core/src/holder/holderProcess.ts':
					'reads /proc/<pid>/stat and the machine id to tell whether the process behind a claim is still there; no task data',
				'packages/task-core/src/holder/parentProcess.ts':
					'reads /proc/<pid>/stat (or asks the OS) for the parent chain of this process, to find the agent session behind a claim; no task data',
				'packages/task-core/src/store/projectLock.ts':
					'the write lock of a local project: one lock file in the data folder, held around every mutation of the local backend',
				'packages/task-core/src/backend/localReplay.testkit.ts':
					'test-only: disposable data folders and their snapshots for the replay cases (cut after each write); nothing shipped imports it',
			},
		},
	},
	'task-service': {
		forbiddenImports: [
			{ pattern: TASK_CLI, why: 'the service is caller-agnostic: it must not know the CLI' },
			{ pattern: APP_MODULE, why: 'the service is caller-agnostic: it must not know the app-module' },
			{ pattern: SHARED_CLI, why: 'CLI libraries belong to task-cli' },
			{ pattern: APP_CORE, why: 'app-core belongs to app-module-task and the registration in task-cli' },
			{ pattern: HTTP_AND_CLI_LIBS, why: 'HTTP and CLI frameworks belong to the adapters' },
			{ pattern: DSL_LIB, why: 'the service is caller-agnostic: it must not know browser components' },
		],
		forbiddenSource: [...NO_CONSOLE_NO_EXIT, ...NO_REGISTRY_WRITE, NO_PROJECT_DATA_DIR, NO_COMPUTED_IMPORT],
		forbiddenImportedNames: NO_TASK_STORE_OUTSIDE_CORE,
		fsAllowlist: {
			why: FS_WHY,
			files: {
				'packages/task-service/src/tasks/write/taskAttachments.ts':
					'reads the bytes of a file kept with a local task (attachments folder of the data dir, path checked to stay inside it); the record goes through the backend',
				'packages/task-service/src/plugins/local/localPlugin.ts':
					'the local storage checks its data folder (exists, writable) for storage check; tasks go through the backend',
				'packages/task-service/src/plugins/forge-common/forgeToken.ts':
					'the github and gitlab storages read their token from the file the config names (the value goes to the HTTP client only, never into a result)',
				'packages/task-service/src/plugins/migrating/routing/nodeIndexFiles.ts':
					'the migrating storage reads its routing index (a project data file: which side holds which task); task data goes through the backends',
				'packages/task-service/src/plugins/migrating/move/nodeWalFiles.ts':
					'the migrating storage appends to its write-ahead log and its migration log (project data files, flushed to the disk before each step); task data goes through the backends',
				'packages/task-service/src/plugins/migrating/worker/nodeWorkerFiles.ts':
					'the background worker of the migrating storage keeps its state, its control file, its heartbeat and its lock as files of the project data folder (exclusive creation for the lock); task data goes through the backends',
				'packages/task-service/src/plugins/github/api/responseCache.ts':
					'the read-through cache of the github storage: answers of GitHub as files in the project data folder; entries older than 30 days are deleted at the first access',
				'packages/task-service/src/migrate/run/migrateJournal.ts':
					'the journal and the lock of a migration: files in the data folder of the target project (task data goes through the backends)',
				'packages/task-service/src/migrate/run/migrateInPlace.ts':
					'the in-place migration reads the draft config file the person names and replaces the project config file (with its .before-migration copy) at the switch; task data goes through the backends',
				'packages/task-service/src/migrate/migrate.testkit.ts':
					'test fixture of the migration tests (disposable folders, folder snapshots); nothing shipped imports it',
				'packages/task-service/src/testing/remoteSandbox.ts':
					'test fixture of the remote storage tests (writes the config.yml of disposable projects); nothing shipped imports it',
				'packages/task-service/src/projects/projectsHealth.ts': 'existence of the registered folders',
				'packages/task-service/src/storage/nodeState.ts':
					'the warnings file of a distributed project (another config on a sender, refusals on this node) in its data folder; no task data',
				'packages/task-service/src/actor/actorFiles.ts':
					'the actor reads the files the delivering layer hands with a message (read only), to verify size and sha256 before the storage copies them',
				'packages/task-service/src/plugins/allowlist-distribute/product.ts':
					'the files of a message are written to a private temp folder the delivering SDK copies them from, removed after the call',
				'packages/task-service/src/plugins/allowlist-distribute/DistributeBackend.ts':
					'reads back the stored files of this node: a write with files is a success only when their bytes are here',
				'packages/task-service/src/actor/applyConfigSync.ts':
					'config sync reads the bytes of the project own config.yml, to replace the shared sections only and keep a backup',
				'packages/task-service/src/testing/distributionSandbox.ts':
					'test fixture of the distribution tests (writes the config.yml of disposable projects); nothing shipped imports it',
				'packages/task-service/src/idempotency/idempotencyJournal.ts':
					'the idempotency journal of a project: one file in the data folder (keys of keyed creates, content hashes, task ids; never a task text), written atomically under its own lock; task data goes through the backends',
				'packages/task-service/src/plugins/gitlab/fake/gitlabUploadStub.testkit.ts':
					'test-only: reads the recorded upload exchange (fixtures/live-upload.json) the stub answers with; nothing in the shipped code imports it',
				'packages/task-service/src/events/queueEventSink.ts': 'the queue publisher configuration files',
				'packages/task-service/src/tasks/shared/taskLog.ts': 'the task log files',
				'packages/task-service/src/storage/tokenCheck.ts':
					'storage check: a token file exists and is readable by its owner only (never read into a result)',
			},
		},
	},
	'task-cli': {
		forbiddenImports: [
			{ pattern: APP_MODULE, why: 'the adapters must not know each other: share through task-service' },
			{ pattern: DSL_LIB, why: 'the CLI has no browser components' },
		],
		forbiddenSource: [
			NO_PROJECT_SDK_OUTSIDE_SERVICE,
			...NO_REGISTRY_WRITE,
			NO_PROJECT_DATA_DIR,
			NO_COMPUTED_IMPORT,
		],
		forbiddenImportedNames: NO_TASK_STORE_OUTSIDE_CORE,
		fsAllowlist: {
			why: FS_WHY,
			files: {
				'packages/task-cli/src/appModuleManifest.ts': 'finds the app-module manifest next to the bundle',
				'packages/task-cli/src/appcore/appModuleStaging.ts':
					'copies the app-module to the config dir for app-core',
				'packages/task-cli/src/cli/io/readText.ts': '--description-file / standard input',
				'packages/task-cli/src/cli/io/readAttachments.ts': '--attach: the image files of a comment',
				'packages/task-cli/src/commands/install/TaskCliCommand.ts': 'self-check temp dir, update state and logs',
				'packages/task-cli/src/commands/install/actorSetup.ts':
					'checks that the actor bundle it names exists next to task.cjs; no task data',
				'packages/task-cli/src/commands/install/actorDefinition.ts':
					'finds the machine program and the actor bundle to define the actor; no task data',
				'packages/task-cli/src/commands/install/updateLog.ts': 'the updater log files',
				'packages/task-cli/src/commands/install/workerProcess.ts':
					'the launch of the background migration worker: the hidden-window script in the temp folder and the log file the worker process appends to',
				'packages/task-cli/src/release/isolatedCliEnv.ts': 'the temp tree of spawned test processes',
				'packages/task-cli/src/appcore/QueueEventsDeclaration.ts': 'the queue-events marker file',
				'packages/task-cli/src/appcore/registerAfterUpdate.ts': 'the app-module registration after an update',
				'packages/task-cli/src/task-updater-entry.ts': 'the updater process',
				'packages/task-cli/src/actor/transientStore.ts':
					'the record of the message the actor is handling (config dir), so that a redelivery ends like one delivery; no task data is read or written',
				'packages/task-cli/src/actor/actor.testkit.ts':
					'test-only: disposable projects and their snapshots for the actor tests; nothing shipped imports it',
			},
		},
	},
	'app-module-task': {
		forbiddenImports: [
			{ pattern: TASK_CLI, why: 'the adapters must not know each other: share through task-service' },
			{ pattern: SHARED_CLI, why: 'CLI libraries belong to task-cli; share through task-service' },
		],
		forbiddenSource: [
			NO_PROJECT_SDK_OUTSIDE_SERVICE,
			...NO_REGISTRY_WRITE,
			NO_PROJECT_DATA_DIR,
			NO_COMPUTED_IMPORT,
		],
		forbiddenImportedNames: NO_TASK_STORE_OUTSIDE_CORE,
		fsAllowlist: {
			why: FS_WHY,
			files: {
				'packages/app-module-task/src/backend/http/changeStream.ts':
					'the change streams (board and pages) stat the task index of a local project (mtime and size) to see a change made by another process; no content is read',
				'packages/app-module-task/src/backend/projects/lastProject.ts':
					'the last created-in project file of the module',
				'packages/app-module-task/src/backend/projects/projects.ts': 'existence of the registered folders',
				'packages/app-module-task/src/backend/testing/routeHarness.ts': 'the route test harness',
				'packages/app-module-task/src/backend/http/serverErrorLog.ts': 'the 5xx log file',
				'packages/app-module-task/src/backend/vitest.setup.ts': 'the test environment',
			},
		},
	},
	'dsl-lib-task': {
		forbiddenImports: [
			{ pattern: TASK_SERVICE, why: 'browser components get their data through props, never from the service' },
			{ pattern: TASK_CORE, why: 'browser components must not read the storage' },
			{ pattern: TASK_CLI, why: 'browser components must not know the CLI' },
			{
				pattern: APP_MODULE,
				why: 'the module loads the components, not the other way round (its backend is Node code)',
			},
			{ pattern: SHARED_CLI, why: 'CLI libraries belong to task-cli' },
			{ pattern: APP_CORE, why: 'app-core belongs to app-module-task and the registration in task-cli' },
			{ pattern: HTTP_AND_CLI_LIBS, why: 'HTTP and CLI frameworks belong to the adapters' },
		],
		allowedImports: {
			patterns: [BROWSER_LIB_IMPORT],
			why: 'a component bundle shares react and the dsl packages with the shell and runs in a browser: no Node builtin (node:*, fs, path...) and no other dependency without a decision recorded in architecture/rules.ts',
		},
		forbiddenSource: [
			NO_PROJECT_SDK_OUTSIDE_SERVICE,
			...NO_REGISTRY_WRITE,
			NO_PROJECT_DATA_DIR,
			NO_COMPUTED_IMPORT,
			// `process.env.NODE_ENV` alone is allowed: the generated entries (dsl-renderer's generator) guard their dev-only key lists with it and
			// the bundle build folds it away (checked: every knownKeys list is `[]` in dist-module/dsl-lib/entries.mjs). Any other process API stays refused.
			{
				pattern: /\bprocess\.(?:env(?!\.NODE_ENV\b)|argv|exit|cwd)\b/,
				why: 'no Node process API in browser code (only process.env.NODE_ENV, which the bundle build replaces)',
			},
		],
	},
};

const IMPORT_PATTERNS = [
	/\bfrom\s*['"]([^'"]+)['"]/g,
	/\bimport\s*['"]([^'"]+)['"]/g,
	/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
	/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

/** Every module specifier a TypeScript source imports (static, side-effect, dynamic, require). */
export function importedModules(source: string): string[] {
	const found = new Set<string>();
	for (const pattern of IMPORT_PATTERNS) {
		for (const match of source.matchAll(pattern)) found.add(match[1]!);
	}
	return [...found];
}

/** Every name an `import { A, B as C }` clause brings in from its module (the name as exported: `A`, `B`). */
export function importedNames(source: string): string[] {
	const names: string[] = [];
	for (const match of source.matchAll(/\bimport\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"][^'"]+['"]/g)) {
		for (const part of match[1]!.split(',')) {
			const name = part
				.trim()
				.replace(/^type\s+/, '')
				.split(/\s+as\s+/)[0]!
				.trim();
			if (name !== '') names.push(name);
		}
	}
	return names;
}

/** True when the source imports the Node file system API (`fs`, `node:fs`, `fs/promises`, `node:fs/promises`). */
export function importsNodeFs(source: string): boolean {
	return importedModules(source).some(specifier => /^(node:)?fs(\/promises)?$/.test(specifier));
}

function stripComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

/**
 * Violations of `rule` in one source file. `relativeImportTarget` turns a relative specifier into a path relative to
 * the repository root, so that `../../task-cli/x` is recognised whichever file it is written in.
 */
export function checkSource(
	file: string,
	source: string,
	rule: PackageRule,
	options: { isTest: boolean; resolveRelative: (specifier: string) => string }
): Violation[] {
	const violations: Violation[] = [];
	for (const specifier of importedModules(source)) {
		const target = specifier.startsWith('.') ? options.resolveRelative(specifier) : specifier;
		for (const { pattern, why } of rule.forbiddenImports) {
			if (pattern.test(target)) {
				violations.push({ file, rule: 'forbidden-import', detail: `imports "${specifier}": ${why}` });
			}
		}
	}
	if (!options.isTest && rule.allowedImports) {
		for (const specifier of importedModules(source)) {
			if (specifier.startsWith('.') || rule.allowedImports.patterns.some(pattern => pattern.test(specifier)))
				continue;
			violations.push({
				file,
				rule: 'unlisted-import',
				detail: `imports "${specifier}": ${rule.allowedImports.why}`,
			});
		}
	}
	const code = stripComments(source);
	for (const { name, why } of rule.forbiddenImportedNames ?? []) {
		if (importedNames(code).includes(name)) {
			violations.push({ file, rule: 'forbidden-imported-name', detail: `imports "${name}": ${why}` });
		}
	}
	if (!options.isTest && rule.fsAllowlist && importsNodeFs(source) && !(file in rule.fsAllowlist.files)) {
		violations.push({
			file,
			rule: 'fs-outside-allowlist',
			detail: `imports the Node file system API: ${rule.fsAllowlist.why}. Add the file to fsAllowlist in architecture/rules.ts only for a reason that is not task data`,
		});
	}
	if (!options.isTest) {
		for (const { pattern, why } of rule.forbiddenSource) {
			if (pattern.test(code)) {
				violations.push({ file, rule: 'forbidden-source', detail: `matches ${pattern}: ${why}` });
			}
		}
	}
	violations.push(...checkPluginFolders(file, source, options));
	violations.push(...checkDistributionSdk(file, source));
	violations.push(...checkMigratingFolder(file, source, options));
	violations.push(...checkActorFolder(file, source, options));
	return violations;
}

/** Internal workspace dependencies declared in a package.json that the rules forbid. */
export function checkManifest(
	file: string,
	manifest: {
		dependencies?: Record<string, string>;
		devDependencies?: Record<string, string>;
		peerDependencies?: Record<string, string>;
	},
	rule: PackageRule
): Violation[] {
	const declared = [
		...Object.keys(manifest.dependencies ?? {}),
		...Object.keys(manifest.devDependencies ?? {}),
		...Object.keys(manifest.peerDependencies ?? {}),
	];
	return declared.flatMap(name =>
		rule.forbiddenImports
			.filter(({ pattern }) => pattern.test(name))
			.map(({ why }) => ({ file, rule: 'forbidden-dependency', detail: `declares "${name}": ${why}` }))
	);
}

// ---- the plugin host seam and the built-in plugins (design 3A.4, 3A.5) ----

const SEAM_DIR = 'packages/task-service/src/plugin-host/';
const PLUGINS_DIR = 'packages/task-service/src/plugins/';
const BUILTIN_LIST = 'packages/task-service/src/plugins/builtinPlugins.ts';
// Code the github and gitlab plugins share. It is no plugin (nothing registers there): only those two plugin folders may import it.
const FORGE_COMMON_DIR = 'packages/task-service/src/plugins/forge-common/';
const FORGE_PLUGIN_DIRS = ['packages/task-service/src/plugins/github/', 'packages/task-service/src/plugins/gitlab/'];
const NODE_BUILTIN = /^node:/;
// The contract of a point a plugin declares: the one file of that plugin other plugins may import.
export const PLUGIN_CONTRACT_FILES: readonly string[] = ['packages/task-service/src/plugins/remote/transport.ts'];

// The one file that imports the SDK delivering distributed writes: the only npm package a plugin file may import.
const DISTRIBUTION_SDK = '@wadeck-app/machine-distribute-client';
const DISTRIBUTION_PRODUCT_FILE = 'packages/task-service/src/plugins/allowlist-distribute/product.ts';

/** Every other file, tests included, reaches the SDK through the client port of that plugin. */
export function checkDistributionSdk(file: string, source: string): Violation[] {
	if (file === DISTRIBUTION_PRODUCT_FILE) return [];
	return importedModules(source)
		.filter(specifier => specifier === DISTRIBUTION_SDK || specifier.startsWith(`${DISTRIBUTION_SDK}/`))
		.map(specifier => ({
			file,
			rule: 'distribution-sdk-outside-product-file',
			detail: `imports "${specifier}": only ${DISTRIBUTION_PRODUCT_FILE} imports it`,
		}));
}

/** True when the import lands on a contract file (written with the `.js` of the emitted file). */
function isPluginContract(target: string): boolean {
	return PLUGIN_CONTRACT_FILES.includes(target.replace(/\.js$/, '.ts'));
}

/** Where a relative specifier lands, extension and all, as a repository-relative path; non-relative ones are returned as they are. */
function landing(specifier: string, resolveRelative: (specifier: string) => string): string {
	return specifier.startsWith('.') ? resolveRelative(specifier) : specifier;
}

/**
 * Folder rules of the plugin mechanism, by the folder of the file checked:
 * - `plugin-host/` (the seam, extractable): imports only its own files and Node built-ins (its tests may add vitest). It knows nothing of task.
 * - `plugins/<id>/` (a built-in plugin): the seam, `plugins/kinds`, its own files, task-core and Node built-ins. Tests are free.
 * - a file of `PLUGIN_CONTRACT_FILES` is what other plugins may also import from its plugin; it imports nothing of its own folder.
 * - `plugins/forge-common/` (code shared by the github and gitlab plugins, no plugin): the same list as a plugin, so it imports
 *   nothing of either plugin; and only `plugins/github/` and `plugins/gitlab/` may import it (`forge-common-import`).
 * - `plugins/` itself (`kinds.ts`, the built-in list): the seam, `plugins/**`, task-core and Node built-ins.
 * - everywhere else in task-service: only the built-in list imports a `plugins/<id>/` folder.
 */
export function checkPluginFolders(
	file: string,
	source: string,
	options: { isTest: boolean; resolveRelative: (specifier: string) => string }
): Violation[] {
	const violations: Violation[] = [];
	const specifiers = importedModules(source);
	const report = (rule: string, specifier: string, why: string): void => {
		violations.push({ file, rule, detail: `imports "${specifier}": ${why}` });
	};
	if (file.startsWith(SEAM_DIR)) {
		for (const specifier of specifiers) {
			const target = landing(specifier, options.resolveRelative);
			const inside = specifier.startsWith('.') && target.startsWith(SEAM_DIR);
			const allowedExternal = NODE_BUILTIN.test(target) || (options.isTest && /^vitest(\/|$)/.test(target));
			if (!inside && !allowedExternal) {
				report(
					'seam-imports-task',
					specifier,
					'plugin-host is the extractable seam: it imports its own files and Node built-ins only, never a task module or a dependency'
				);
			}
		}
	} else if (file.startsWith(PLUGINS_DIR) && !options.isTest) {
		// A plugin's own folder is `plugins/<id>/`, its category sub-folders included.
		const rest = file.slice(PLUGINS_DIR.length);
		const own = rest.includes('/') ? PLUGINS_DIR + rest.slice(0, rest.indexOf('/') + 1) : undefined;
		for (const specifier of specifiers) {
			const target = landing(specifier, options.resolveRelative);
			let allowed: boolean;
			if (
				specifier.startsWith('.') &&
				target.startsWith(FORGE_COMMON_DIR) &&
				own !== FORGE_COMMON_DIR &&
				!FORGE_PLUGIN_DIRS.includes(own ?? '')
			) {
				report(
					'forge-common-import',
					specifier,
					'plugins/forge-common is shared by the github and gitlab plugins only; another plugin keeps its own code'
				);
				continue;
			}
			if (
				PLUGIN_CONTRACT_FILES.includes(file) &&
				specifier.startsWith('.') &&
				own !== undefined &&
				target.startsWith(own)
			) {
				report(
					'plugin-contract-imports-own-plugin',
					specifier,
					'a contract file is imported by other plugins: it imports nothing of its own plugin'
				);
				continue;
			}
			if (specifier.startsWith('.')) {
				allowed =
					target.startsWith(SEAM_DIR) ||
					(own === undefined
						? target.startsWith(PLUGINS_DIR)
						: target.startsWith(own) ||
							isPluginContract(target) ||
							/^packages\/task-service\/src\/plugins\/kinds(\.|$)/.test(target) ||
							// Refused above (forge-common-import) to every folder but the two forge plugins.
							target.startsWith(FORGE_COMMON_DIR));
			} else {
				allowed =
					NODE_BUILTIN.test(target) ||
					target === '@wadeck-app/task-core' ||
					(file === DISTRIBUTION_PRODUCT_FILE && target === DISTRIBUTION_SDK);
			}
			if (!allowed) {
				report(
					'plugin-imports-outside-seam',
					specifier,
					'a built-in plugin imports the seam (plugin-host), plugins/kinds, its own files, the contract file of another plugin, task-core and Node built-ins only'
				);
			}
		}
	} else if (
		file.startsWith('packages/task-service/src/') &&
		!file.startsWith(PLUGINS_DIR) &&
		!options.isTest &&
		file !== BUILTIN_LIST
	) {
		for (const specifier of specifiers) {
			const target = landing(specifier, options.resolveRelative);
			if (specifier.startsWith('.') && /^packages\/task-service\/src\/plugins\/[^/]+\//.test(target)) {
				report(
					'plugin-folder-import',
					specifier,
					'only plugins/builtinPlugins.ts imports a plugin folder; ask the registry for the plugin'
				);
			}
		}
	}
	return violations;
}

// ---- the migrating storage is agnostic (plan 2026-11-15_migrating-wrapper, decision D13) ----

const MIGRATING_DIR = 'packages/task-service/src/plugins/migrating/';
// A kind of storage, wherever it is written inside a name or a text (`createLocalBackend`, `isGithub`, `LOCAL_CAPABILITIES`).
const STORAGE_KIND_NAME = /local|github|gitlab/i;

/**
 * The migrating storage works for any pair of storages: it reads capabilities, traits, locations and the port, and never names a
 * kind of storage. No code (comments are not code) of a non-test file of `plugins/migrating/` contains `local`, `github` or
 * `gitlab`, in a name or in a text: whatever one backend needs from the wrapper must come through a trait or a capability. Its tests
 * build the pairs and are free.
 */
export function checkMigratingFolder(file: string, source: string, options: { isTest: boolean }): Violation[] {
	if (options.isTest || !file.startsWith(MIGRATING_DIR)) return [];
	const found = STORAGE_KIND_NAME.exec(stripComments(source));
	if (found === null) return [];
	return [
		{
			file,
			rule: 'migrating-names-a-storage',
			detail: `names a kind of storage ("${found[0]}"): the migrating storage is agnostic and works from capabilities, traits and locations only; make the fact a trait or a capability of the side that needs it`,
		},
	];
}

// ---- the actor is a third adapter (storage plugins design, "Actor") ----

const ACTOR_DIR = 'packages/task-cli/src/actor/';
const ACTOR_IMPORT = /^(node:.+|@wadeck-app\/task-(core|service))$/;

/**
 * The actor is shipped in the task-cli package but is no part of the CLI: `src/actor/` imports its own files, task-service,
 * task-core and Node built-ins only, never prints with console (stdout carries its protocol only), and nothing else of the CLI
 * imports it. Tests and test kits are free.
 */
export function checkActorFolder(
	file: string,
	source: string,
	options: { isTest: boolean; resolveRelative: (specifier: string) => string }
): Violation[] {
	if (options.isTest || file.endsWith('.testkit.ts') || !file.startsWith('packages/task-cli/src/')) return [];
	const violations: Violation[] = [];
	const inside = file.startsWith(ACTOR_DIR);
	for (const specifier of importedModules(source)) {
		const relative = specifier.startsWith('.');
		const target = landing(specifier, options.resolveRelative);
		if (inside && !(relative ? target.startsWith(ACTOR_DIR) : ACTOR_IMPORT.test(specifier))) {
			violations.push({
				file,
				rule: 'actor-imports-outside',
				detail: `imports "${specifier}": the actor imports its own files, task-service, task-core and Node built-ins only`,
			});
		}
		if (!inside && relative && target.startsWith(ACTOR_DIR)) {
			violations.push({
				file,
				rule: 'actor-imported',
				detail: `imports "${specifier}": the actor is an adapter of its own; share through task-service`,
			});
		}
	}
	if (inside && /\bconsole\.\w+\s*\(/.test(stripComments(source))) {
		violations.push({ file, rule: 'actor-console', detail: 'calls console: stdout carries the protocol only' });
	}
	return violations;
}
