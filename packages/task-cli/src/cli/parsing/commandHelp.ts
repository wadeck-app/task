// `task <command> [<subcommand>] --help`: one entry per command and subcommand (commandHelp.test.ts fails for any without one).
// Needs no project.

export interface CommandHelp {
	does: string;
	usage: string;
	/** `[flag, meaning]`; empty when the command takes none. */
	options: ReadonlyArray<readonly [string, string]>;
	example: string;
	/** When to use it, and what to use instead. */
	when: string;
}

type Options = CommandHelp['options'];

const entry = (does: string, usage: string, options: Options, example: string, when: string): CommandHelp => ({
	does,
	usage,
	options,
	example,
	when,
});

const JSON_FLAG: Options[number] = ['--json', 'JSON output; errors become {"error","hint"}'];
const LEASE_FLAG: Options[number] = ['--lease <n>m|h|d', 'hold the task under a lease of that length (up to 7d)'];
const HOLDER_FLAGS: Options = [
	['--holder-pid <pid>|auto', 'the process standing for the worker, so that its death frees the task early (with a lease)'],
	['--holder-session <id>', 'free text naming the agent session (with a lease)'],
];
const TEXT_FLAGS: Options = [['--file <path|->', 'read the text from a file, or from standard input with -']];
const LIST_FILTERS: Options = [
	['--status a,b', 'only these statuses'],
	['--priority a,b', 'only these priorities'],
	['--order <name>', 'ordering plugin (priority-then-oldest)'],
	['--fresh', 'github and gitlab: read from the server, not from the cache'],
];

const AGENT_OR_PERSON =
	'Agents and workers: task next, or task set-assignee <id> <name> --lease 30m. A person taking responsibility: no --lease.';

const MIGRATE_STORAGE = 'task storage migrate';
const storageMigrate = (sub: string, does: string, options: Options, when: string): CommandHelp =>
	entry(does, `${MIGRATE_STORAGE} ${sub} [-p <project>] [--json]`, options, `${MIGRATE_STORAGE} ${sub} -p my-app`, when);

/** Key: the command words, e.g. `storage migrate start`. */
export const COMMAND_HELP: Readonly<Record<string, CommandHelp>> = {
	new: entry(
		'Create a task.',
		'task new <title...> [--description <text>] [--priority <p>] [--parent <id>] [--attach <file>[#alt]] [--not-before <iso>] [--requester <name>] [--idempotency-key <key>] [--json]',
		[
			['--description <text>', 'the full text, when the title is not enough'],
			['--idempotency-key <key>', 'makes a retry answer the first task instead of creating a second one'],
			JSON_FLAG,
		],
		'task new "Fix the login page" --priority high',
		'To record new work. To change an existing task use set-title, set-description or comment.'
	),
	list: entry(
		'List tasks as JSON (closed ones hidden).',
		'task list [--all] [--actionable|--open] [--status a,b] [--assignee <name>|--unassigned|--available] [--as <name>] [--label a,b] [--parent <id>] [--tree] [--all-projects] [--follow]',
		[
			['--actionable', 'exactly what task next would offer, plus what --as already holds'],
			['--open', 'every non-closed task, blocked and held ones included'],
			['--available', 'no live lease, and unassigned, expired, or assigned to --as'],
			['--as <name>', 'with --actionable or --available (else TASK_WORKER, else the agent session id); both refuse a closed --status'],
			['--label a,b', 'only tasks carrying any of these labels, e.g. task list --label ui,bug (also with --follow)'],
			...LIST_FILTERS,
		],
		'task list --actionable --as worker-1',
		'To look without taking. To take work use task next; for one task use task show.'
	),
	show: entry(
		'Show one task in detail.',
		'task show <id> [--with-parent] [--with-children] [--json]',
		[['--with-parent', 'add the parent summary'], ['--with-children', 'add the children summaries'], JSON_FLAG],
		'task show TASK-12 --json',
		'Before changing or taking a task. For its changes over time use task history.'
	),
	attach: entry(
		'Copy files onto a task (local storage).',
		'task attach <id> <file>[#alt]...',
		[],
		'task attach TASK-12 ./screenshot.png#"login error"',
		'For files of the task itself. For an image inside a discussion use task comment --attach.'
	),
	history: entry(
		'Show the changes of a task.',
		'task history <id> [--all] [--follow] [--json]',
		[['--all', 'every change, not only status changes'], ['--follow', 'keep printing new status changes'], JSON_FLAG],
		'task history TASK-12 --all',
		'To understand how a task got here. For its current state use task show.'
	),
	'set-status': entry(
		'Change the status of a task.',
		'task set-status <id> <status>',
		[],
		'task set-status TASK-12 done',
		'When work starts or ends. The valid values: task status list. Closing a task does not unset its assignee.'
	),
	'set-type': entry('Set the type of a task.', 'task set-type <id> <type>', [], 'task set-type TASK-12 bug', 'To classify a task; valid values: task type list. Use a label (add-label) for free tags.'),
	'unset-type': entry('Clear the type of a task.', 'task unset-type <id>', [], 'task unset-type TASK-12', 'When no type fits. To change it use set-type.'),
	'add-label': entry('Add a label.', 'task add-label <id> <label>', [], 'task add-label TASK-12 waiting', 'For free tags; "waiting" parks a task so that next skips it. For a single classification use set-type.'),
	'remove-label': entry('Remove a label.', 'task remove-label <id> <label>', [], 'task remove-label TASK-12 waiting', 'To drop a tag, e.g. to un-park a task.'),
	'set-parent': entry('Attach a task under a parent.', 'task set-parent <id> <parent-id>', [], 'task set-parent TASK-13 TASK-12', 'For a part of a bigger task. For an ordering constraint use task link <id> blockedBy <other>.'),
	'remove-parent': entry('Make a task a root task again.', 'task remove-parent <id>', [], 'task remove-parent TASK-13', 'To detach a sub-task; to move it, use set-parent with the new parent.'),
	children: entry('List the children of a task.', 'task children <id> [--recursive]', [['--recursive', 'the whole subtree']], 'task children TASK-12 --recursive', 'For what lies under a task; for the whole tree use task tree.'),
	parents: entry('List the ancestors of a task.', 'task parents <id>', [], 'task parents TASK-13', 'For the context of a sub-task.'),
	tree: entry('Show the whole tree containing a task.', 'task tree <id>', [], 'task tree TASK-13', 'To see siblings and ancestors at once. For every project tree use task list --tree.'),
	link: entry('Link two tasks.', 'task link <id> <blockedBy|duplicateOf|causedBy> <target-id>', [], 'task link TASK-13 blockedBy TASK-12', 'For relations between tasks; next skips a blocked one. For a part-of relation use set-parent.'),
	unlink: entry('Remove a link.', 'task unlink <id> <type> <target-id>', [], 'task unlink TASK-13 blockedBy TASK-12', 'When the relation no longer holds.'),
	links: entry('Show the links of a task.', 'task links <id>', [], 'task links TASK-13', 'To see what blocks a task; task show has the rest.'),
	'set-meta': entry('Set a metadata value.', 'task set-meta <id> <key> <value>', [], 'task set-meta TASK-12 branch fix/login', 'For data of tools and scripts. Text for people goes in task comment.'),
	'unset-meta': entry('Remove a metadata key.', 'task unset-meta <id> <key>', [], 'task unset-meta TASK-12 branch', 'When the value is obsolete.'),
	'set-not-before': entry('Set the date before which a task cannot be worked.', 'task set-not-before <id> <iso-instant>', [], 'task set-not-before TASK-12 2027-01-15T09:00Z', 'To postpone a task; next skips it until then. To park it without a date use add-label waiting.'),
	'unset-not-before': entry('Remove the not-before date.', 'task unset-not-before <id>', [], 'task unset-not-before TASK-12', 'When the task can be worked now.'),
	'set-title': entry('Change the title.', 'task set-title <id> <title...>', [], 'task set-title TASK-12 Fix the login page', 'For the headline. The full text goes in set-description.'),
	'set-description': entry('Change the description.', 'task set-description <id> <text...> [--file <path|->]', TEXT_FLAGS, 'task set-description TASK-12 --file notes.md', 'For what the task is. Progress and results go in task comment.'),
	comment: entry('Add a comment.', 'task comment <id> <text...> [--file <path|->] [--author <name>] [--attach <file>[#alt]] [--json]', [...TEXT_FLAGS, ['--author <name>', 'who wrote it'], ['--attach <file>[#alt]', 'image to add (repeatable)'], JSON_FLAG], 'task comment TASK-12 "Done, see branch fix/login" --author worker-1', 'For progress, questions and results. To change what the task is use set-description.'),
	comments: entry('List the comments of a task.', 'task comments <id> [--json]', [JSON_FLAG], 'task comments TASK-12', 'To read the discussion before working.'),
	'comment-edit': entry('Replace the text of a comment.', 'task comment-edit <id> <comment-id> <text...> [--file <path|->]', TEXT_FLAGS, 'task comment-edit TASK-12 c1a2 "Fixed wording"', 'To correct a mistake; for new information add a comment. Ids: task comments.'),
	'comment-rm': entry('Remove a comment.', 'task comment-rm <id> <comment-id>', [], 'task comment-rm TASK-12 c1a2', 'For a comment posted by mistake; otherwise prefer comment-edit.'),
	'set-priority': entry('Set the priority.', 'task set-priority <id> <priority>', [], 'task set-priority TASK-12 high', 'To order work: next takes the highest priority first.'),
	'unset-priority': entry('Remove the priority (the default applies).', 'task unset-priority <id>', [], 'task unset-priority TASK-12', 'When the default priority is right.'),
	'set-assignee': entry(
		'Say who is responsible for a task and works on it.',
		'task set-assignee <id> <name...> [--lease <n>m|h|d] [--expected <name>|--expected-none] [--force] [--holder-pid <pid>|auto] [--holder-session <id>] [--json]',
		[
			LEASE_FLAG,
			['--expected <name>', 'only when that name is the assignee (also overrides its live lease; not with --lease on distributed or remote)'],
			['--expected-none', 'only when nobody is assigned'],
			['--force', 'override a live lease held by another name'],
			...HOLDER_FLAGS,
			JSON_FLAG,
		],
		'task set-assignee TASK-12 worker-1 --lease 30m',
		'An agent or worker: always --lease (the same name again renews it). A person: no --lease, no expiry. To take whatever comes next use task next.'
	),
	'unset-assignee': entry(
		'Remove the assignee (and its lease).',
		'task unset-assignee <id> [--expected <name>] [--force] [--json]',
		[
			['--expected <name>', 'only when that name is the assignee; needed (or --force) under a live lease'],
			['--force', 'override a live lease'],
			JSON_FLAG,
		],
		'task unset-assignee TASK-12 --expected worker-1',
		'A worker giving a task up: --expected with its own name. To hand it to someone else use set-assignee.'
	),
	next: entry(
		'Take the first available task, under a lease.',
		'task next --as <name> [--status a,b] [--priority a,b] [--order <name>] [--lease <n>m|h|d] [--include-blocked] [--holder-pid <pid>|auto] [--holder-session <id>] [--fresh] [--json]',
		[['--as <name>', 'who takes it (else TASK_WORKER, else the agent session id)'], LEASE_FLAG, ['--include-blocked', 'offer blocked tasks too'], ...HOLDER_FLAGS, ...LIST_FILTERS, JSON_FLAG],
		'task next --as worker-1 --lease 1h --json',
		'Agents and workers looking for work. For a task you already chose use set-assignee --lease; to only look use task list --actionable. It never returns a task with a live lease, your own included.'
	),
	claim: entry(
		'Removed. Replaced by task set-assignee --lease and task next.',
		'task set-assignee <id> <name> --lease <n>m|h|d',
		[LEASE_FLAG],
		'task set-assignee TASK-12 worker-1 --lease 30m',
		AGENT_OR_PERSON
	),
	release: entry(
		'Removed. Replaced by task unset-assignee.',
		'task unset-assignee <id> --expected <name>',
		[['--expected <name>', 'the name giving the task up'], ['--force', 'override a live lease']],
		'task unset-assignee TASK-12 --expected worker-1',
		'To give a task up.'
	),
	find: entry('Find tasks by id prefix or title text.', 'task find <query> [--limit N] [--json]', [['--limit N', '1 to 20 (default 8)'], JSON_FLAG], 'task find login', 'When you do not know the id. For filtering by state use task list.'),
	labels: entry('List the labels in use.', 'task labels [--json]', [JSON_FLAG], 'task labels', 'Before inventing a label.'),
	'labels sync': entry('github or gitlab: create the status and type labels of the config.', 'task labels sync [--dry-run] [--json]', [['--dry-run', 'say what would be created'], JSON_FLAG], 'task labels sync --dry-run', 'After changing statuses or types of a forge project.'),
	delete: entry('Delete tasks.', 'task delete <id>[,<id>...] | --all | --filter <field>=<value> [--dry-run] [--cascade-delete]', [['--dry-run', 'show what would be deleted'], ['--cascade-delete', 'delete the descendants too']], 'task delete --filter status=done --dry-run', 'For tasks made by mistake. Finished work is closed with set-status, not deleted.'),
	config: entry('Commands on the project config of a distributed project.', 'task config sync [-p <project>]', [], 'task config sync', 'Only allowlist-distribute projects; see task config sync --help.'),
	'config sync': entry('allowlist-distribute: send the shareable config to every machine.', 'task config sync [-p <project>] [--no-wait]', [['--no-wait', 'send and do not wait']], 'task config sync', 'After editing statuses, types, priorities, fields, defaults or board.'),
	type: entry('Manage the task types of the project.', 'task type list|add|remove', [], 'task type list', 'To see or change the valid types; to type a task use set-type.'),
	'type list': entry('List the valid types.', 'task type list', [], 'task type list', 'Before set-type.'),
	'type add': entry('Add a valid type.', 'task type add <name>', [], 'task type add bug', 'When a new kind of work appears; for free tags use add-label.'),
	'type remove': entry('Remove a valid type.', 'task type remove <name>', [], 'task type remove bug', 'When a type is no longer used.'),
	status: entry('The statuses of the project.', 'task status list [--json]', [JSON_FLAG], 'task status list', 'To know the valid values of set-status.'),
	'status list': entry('List the statuses with the default and terminal ones.', 'task status list [--json]', [JSON_FLAG], 'task status list', 'Before set-status; a task changes status with set-status.'),
	storage: entry('Where the tasks of a project are stored.', 'task storage show|check|manifest|help|migrate', [], 'task storage check', 'To inspect or move the storage; day-to-day work needs none of it.'),
	'storage show': entry('Show the storage of the project; opens nothing.', 'task storage show [-p <project>] [--json]', [JSON_FLAG], 'task storage show', 'To know what a project uses. To test it use storage check.'),
	'storage check': entry('Validate config, tokens and backend.', 'task storage check [-p <project>] [--json]', [JSON_FLAG], 'task storage check', 'After editing the storage section, or when a command fails on the backend.'),
	'storage manifest': entry('Print the allow patterns of the allowlist-distribute storage.', 'task storage manifest', [], 'task storage manifest', 'Only when setting up or upgrading distribution.'),
	'storage help': entry('Step-by-step guides.', 'task storage help [github]', [], 'task storage help github', 'To create or repair a forge token.'),
	'storage migrate': entry('Move the tasks to another storage in the background.', 'task storage migrate start|status|pause|resume|log|finalize|abort', [], 'task storage migrate status', 'For a migrating storage. A one-shot copy between two projects is task migrate.'),
	'storage migrate start': storageMigrate('start', 'Start the background move.', [['--dry-run', 'plan only'], ['--allow-loss <kinds>', 'accept these losses'], JSON_FLAG], 'Once the project storage is type migrating; try --dry-run first.'),
	'storage migrate status': storageMigrate('status', 'Show how far the move is.', [JSON_FLAG], 'To follow a move; details with storage migrate log.'),
	'storage migrate pause': storageMigrate('pause', 'Pause the worker.', [JSON_FLAG], 'To stop for a while; to give up use abort.'),
	'storage migrate resume': storageMigrate('resume', 'Resume a paused or stopped move.', [JSON_FLAG], 'After pause, or after fixing what stopped it.'),
	'storage migrate log': storageMigrate('log', 'Print the log of the move.', [['--follow', 'keep printing'], ['--tail <n>', 'last n lines'], JSON_FLAG], 'To see why a task is not moved.'),
	'storage migrate finalize': storageMigrate('finalize', 'Switch the project to the new storage.', [JSON_FLAG], 'When status says every task is moved.'),
	'storage migrate abort': storageMigrate('abort', 'Give the move up.', [['--keep-moved', 'keep the tasks already moved'], JSON_FLAG], 'When the new storage is not wanted; to stop for a while use pause.'),
	'storage migrate worker': entry('Internal: what the background process runs.', 'task storage migrate worker -p <project>', [['-p <project>', 'the project']], 'task storage migrate worker -p my-app', 'Only to run the move in the foreground; normally use storage migrate start.'),
	migrate: entry(
		'Copy tasks between two projects, or change the storage of one in place.',
		'task migrate --from <project> --to <project> [--dry-run] | --in-place --to-config <file> [-p <project>]',
		[['--dry-run', 'plan and losses, nothing written'], ['--allow-loss <kinds>', 'accept these losses'], ['--resume', 'continue an unfinished run'], JSON_FLAG],
		'task migrate --from old-app --to new-app --dry-run',
		'For a one-shot move; always --dry-run first. A background move of a live project is task storage migrate.'
	),
	projects: entry('Figures across projects.', 'task projects summary [--json]', [JSON_FLAG], 'task projects summary', 'For the figures of every project at once.'),
	'projects summary': entry('Open and total tasks per project.', 'task projects summary [--json]', [JSON_FLAG], 'task projects summary', 'For an overview; for the tasks themselves use task list --all-projects.'),
	cli: entry('Maintenance of the task CLI itself.', 'task cli <subcommand>', [], 'task cli version', 'Not about tasks: versions, updates, logs and registration.'),
	'cli version': entry('Show the version.', 'task cli version', [], 'task cli version', 'When reporting a problem.'),
	'cli update': entry('Update to the latest version.', 'task cli update [--check] [--log]', [['--check', 'only say whether there is one'], ['--log', 'show the update log'], JSON_FLAG], 'task cli update --check', 'After a release; to go back use cli rollback.'),
	'cli rollback': entry('Go back to the previous version.', 'task cli rollback', [], 'task cli rollback', 'Only when an update broke something.'),
	'cli self-check': entry('Validate the installation.', 'task cli self-check', [], 'task cli self-check', 'When a command behaves oddly; for a project storage use storage check.'),
	'cli logs': entry("Print today's invocation log.", 'task cli logs [--follow]', [['--follow', 'keep printing']], 'task cli logs', 'To find out why a command or an event failed.'),
	'cli register': entry('Tell app-core where the task module is.', 'task cli register [--json]', [JSON_FLAG], 'task cli register', 'Normally done by cli update; run it when the module is missing in app-core.'),
	'cli unregister': entry('Remove the task module from app-core.', 'task cli unregister [--json]', [JSON_FLAG], 'task cli unregister', 'Only to remove the module; to refresh it use cli register.'),
	'cli declare-events': entry('Declare the task events to the queue now.', 'task cli declare-events [--json]', [JSON_FLAG], 'task cli declare-events', "Normally automatic; after updating queue-cli or losing the queue's catalogue."),
};

/** Words of a command line that are subcommands: the longest entry that matches wins. */
export function helpKey(command: string, rest: readonly string[]): string | undefined {
	for (let words = Math.min(2, rest.length); words >= 0; words--) {
		const key = [command, ...rest.slice(0, words)].join(' ');
		if (Object.hasOwn(COMMAND_HELP, key)) return key;
	}
	return undefined;
}

/** True when `--help` or `-h` is among the arguments (not after `--`, where it is text). */
export function asksHelp(rest: readonly string[]): boolean {
	const end = rest.indexOf('--');
	return (end === -1 ? rest : rest.slice(0, end)).some(arg => arg === '--help' || arg === '-h');
}

export function renderHelp(key: string): string {
	const help = COMMAND_HELP[key]!;
	const width = Math.max(0, ...help.options.map(([flag]) => flag.length));
	return [
		`task ${key} - ${help.does}`,
		'',
		`Usage: ${help.usage}`,
		...(help.options.length === 0
			? ['Options: none']
			: ['Options:', ...help.options.map(([flag, meaning]) => `  ${flag.padEnd(width)}  ${meaning}`)]),
		`Example: ${help.example}`,
		`When to use: ${help.when}`,
	].join('\n');
}
