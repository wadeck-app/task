// Task commands that change a task: new, set-status, link/unlink, set-type, unset-type, add-label, remove-label, set-parent, remove-parent,
// set-meta, unset-meta, set-title, set-description.
import {
	ALL_LINK_NAMES,
	NOT_BEFORE_META_KEY,
	addLabel,
	attachFiles,
	attachmentViews,
	checkPriorityForCreate,
	checkTaskAttachments,
	createTask,
	deliverEvents,
	linkTasks,
	normalizeNotBefore,
	removeLabel,
	removeParent,
	setMeta,
	setParent,
	setStatus,
	setTaskPriority,
	setTaskText,
	setType,
	unlinkTasks,
	unsetMeta,
	unsetType,
	withDescription,
	withTaskKey,
} from '@wadeck-app/task-service';
import type {
	CreateTaskResult,
	EventSink,
	LinkTasksResult,
	SetStatusResult,
	TaskChangeResult,
	TaskServiceContext,
} from '@wadeck-app/task-service';

import type { ProjectCommand } from '../cli/env.js';
import { errorOutput, failure, jsonResult, taskLine } from '../cli/output.js';
import type { CommandResult } from '../cli/output.js';
import { readAttachments } from '../cli/readAttachments.js';
import { readTextSource } from '../cli/readText.js';

const NEW_USAGE =
	'Usage: task new <text> [--description <text> | --description-file <path|->] [--parent <id>] [--requester <name>] [--priority <p>] [--not-before <iso>] [--attach <file>[#alt]]... [--idempotency-key <key>]\n' +
	'--attach keeps an image next to the task (local storage only, see task attach): checked before the task is created; a refused file creates nothing.\n' +
	'<text> is the title; a text longer than 90 characters becomes a headline (title) plus the full text (description) unless a description is given.\n' +
	'--priority <p> sets one of the project priorities at creation (same validation as set-priority; a refused value creates nothing).\n' +
	'--requester names who asks (1 to 80 characters, never defaulted): stored in the metadata key requester and carried by onTaskCreated.\n' +
	'--not-before <iso> sets the date before which the task cannot be worked (an instant with its time zone, e.g. 2026-12-20T15:40Z): task next and task list --actionable skip it until then, task list --open still shows it with its date. Stored in the metadata key notBefore.\n' +
	'--idempotency-key makes the create safe to repeat: the same key with the same content answers the task of the first attempt instead of creating a second one (8 to 128 letters, digits or . _ : -; a UUID works).';

export const runNew: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	let title: string | undefined;
	let description: string | undefined;
	let descriptionFile: string | undefined;
	let parentArg: string | undefined;
	let idempotencyKey: string | undefined;
	let requester: string | undefined;
	let notBefore: string | undefined;
	let priority: string | undefined;
	const attachSpecs: string[] = [];
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i]!;
		if (arg === '--idempotency-key') {
			idempotencyKey = rest[i + 1];
			if (!idempotencyKey) {
				return errorOutput(jsonMode, '--idempotency-key requires a key', NEW_USAGE);
			}
			i++;
		} else if (arg === '--requester') {
			requester = rest[i + 1];
			if (requester === undefined) {
				return errorOutput(jsonMode, '--requester requires a name', NEW_USAGE);
			}
			i++;
		} else if (arg === '--priority') {
			priority = rest[i + 1];
			if (priority === undefined) {
				return errorOutput(jsonMode, '--priority requires a priority of the project', NEW_USAGE);
			}
			i++;
		} else if (arg === '--not-before') {
			notBefore = rest[i + 1];
			if (notBefore === undefined) {
				return errorOutput(
					jsonMode,
					'--not-before requires a date with its time zone, e.g. 2026-12-20T15:40Z',
					NEW_USAGE
				);
			}
			i++;
		} else if (arg === '--attach') {
			const spec = rest[i + 1];
			if (spec === undefined) {
				return errorOutput(
					jsonMode,
					'--attach requires an image file (task new "<title>" --attach shot.png)',
					NEW_USAGE
				);
			}
			attachSpecs.push(spec);
			i++;
		} else if (arg === '--parent') {
			parentArg = rest[i + 1];
			if (!parentArg) {
				return errorOutput(jsonMode, '--parent requires a task id', NEW_USAGE);
			}
			i++;
		} else if (arg === '--description') {
			description = rest[i + 1];
			if (!description) {
				return errorOutput(jsonMode, '--description requires a text', NEW_USAGE);
			}
			i++;
		} else if (arg === '--description-file') {
			descriptionFile = rest[i + 1];
			if (!descriptionFile) {
				return errorOutput(jsonMode, '--description-file requires a path (or - for standard input)', NEW_USAGE);
			}
			i++;
		} else if (arg.startsWith('--')) {
			return errorOutput(jsonMode, `unknown flag: ${arg}`, NEW_USAGE);
		} else if (title === undefined) {
			title = arg;
		}
	}
	if (description !== undefined && descriptionFile !== undefined) {
		return errorOutput(jsonMode, '--description and --description-file cannot be combined', NEW_USAGE);
	}
	if (descriptionFile !== undefined) {
		try {
			description = readTextSource(descriptionFile);
		} catch (error) {
			// Relative paths are read from the current directory: the usage line is the hint.
			return errorOutput(jsonMode, error instanceof Error ? error.message : String(error), NEW_USAGE);
		}
	}
	if (!title && !description) {
		return errorOutput(jsonMode, 'missing description', NEW_USAGE);
	}
	// A bad date is refused before anything is created.
	let notBeforeValue: string | undefined;
	try {
		notBeforeValue = notBefore === undefined ? undefined : normalizeNotBefore(notBefore);
	} catch (error) {
		return failure(jsonMode, error);
	}
	// A bad priority is refused before anything is created, like a bad date.
	let priorityValue: string | undefined;
	if (priority !== undefined) {
		try {
			priorityValue = await checkPriorityForCreate(ctx, priority);
		} catch (error) {
			return failure(jsonMode, error);
		}
	}
	// The files are read and checked, and the storage asked whether it keeps them, BEFORE the create: a refused file creates nothing.
	let attachments: ReturnType<typeof readAttachments> = [];
	if (attachSpecs.length > 0) {
		try {
			attachments = readAttachments(attachSpecs);
			checkTaskAttachments(ctx, attachments);
		} catch (error) {
			return error instanceof Error && error.name === 'Error'
				? errorOutput(jsonMode, error.message, NEW_USAGE)
				: failure(jsonMode, error);
		}
	}
	let created: CreateTaskResult;
	try {
		created = await createTask(
			ctx,
			{ title, description, parent: parentArg, ...(requester === undefined ? {} : { requester }) },
			idempotencyKey === undefined ? {} : { idempotencyKey }
		);
	} catch (error) {
		return failure(jsonMode, error);
	}
	await deliverEvents(eventSink, created.events);
	// The priority is a second write right after the create: a failure names the task and the fix.
	if (priorityValue !== undefined) {
		try {
			const ranked = await setTaskPriority(ctx, { id: created.task.id, priority: priorityValue });
			await deliverEvents(eventSink, ranked.events);
			created = { ...created, task: ranked.task };
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			return errorOutput(
				jsonMode,
				`task ${created.task.id} was created but its priority could not be stored: ${reason}`,
				`Set it with: task set-priority ${created.task.id} ${priorityValue}`
			);
		}
	}
	// The date is a second write (metadata) right after the create: a failure names the task and the fix.
	if (notBeforeValue !== undefined) {
		try {
			const dated = await setMeta(ctx, { id: created.task.id, key: NOT_BEFORE_META_KEY, value: notBeforeValue });
			await deliverEvents(eventSink, dated.events);
			created = { ...created, task: dated.task };
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			return errorOutput(
				jsonMode,
				`task ${created.task.id} was created but its not-before date could not be stored: ${reason}`,
				`Set it with: task set-not-before ${created.task.id} ${notBeforeValue}`
			);
		}
	}
	// The files are a third write right after the create: a failure names the task and the fix. A repeated keyed create attaches nothing again.
	let attached: ReturnType<typeof attachmentViews> | undefined;
	if (attachments.length > 0 && created.duplicate !== true) {
		try {
			const stored = await attachFiles(ctx, { id: created.task.id, attachments });
			created = { ...created, task: stored.task };
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			return errorOutput(
				jsonMode,
				`task ${created.task.id} was created but its attachments could not be stored: ${reason}`,
				`Attach them with: task attach ${created.task.id} ${attachSpecs.join(' ')}`
			);
		}
	}
	if (attachments.length > 0) attached = attachmentViews(ctx, created.task);
	const withFiles = <T extends object>(answer: T): T | (T & { attachments: ReturnType<typeof attachmentViews> }) =>
		attached === undefined ? answer : { ...answer, attachments: attached };
	if (idempotencyKey === undefined) return jsonResult(withFiles(withTaskKey(ctx, withDescription(created.task))));
	// With a key the answer says whether this is the task of an earlier attempt; the sentence goes to stderr, the JSON stays the answer.
	if (created.duplicate === true) {
		process.stderr.write(
			`already created (same idempotency key): task ${created.task.id}, nothing was created again\n`
		);
	} else if (created.recreated === true) {
		process.stderr.write(
			`the task of the earlier attempt with this idempotency key no longer exists: a new task ${created.task.id} was created\n`
		);
	}
	return jsonResult(
		withFiles({ ...withTaskKey(ctx, withDescription(created.task)), duplicate: created.duplicate === true })
	);
};

/** The warning for a task closed while still blocked, printed on stderr. */
function openBlockersWarning(ctx: TaskServiceContext, result: SetStatusResult): string {
	const lines = result.openBlockers.map(blocker => taskLine(withTaskKey(ctx, blocker)));
	return `Warning: task ${result.task.id} is now ${result.task.status} but still blocked by ${result.openBlockers.length} open task(s):\n${lines.join('\n')}\n`;
}

export const runSetStatus: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	const [id, status] = rest;
	if (!id || !status) {
		return errorOutput(jsonMode, 'missing arguments', 'Usage: task set-status <id> <status>');
	}
	let result: SetStatusResult;
	try {
		result = await setStatus(ctx, { id, status });
	} catch (error) {
		return failure(jsonMode, error);
	}
	// The status change is delivered before the open-blocker warning, the unblocked events after it.
	const [statusChange, ...unblockedEvents] = result.events;
	await deliverEvents(eventSink, [statusChange!]);
	if (result.openBlockers.length > 0) {
		process.stderr.write(openBlockersWarning(ctx, result));
	}
	await deliverEvents(eventSink, unblockedEvents);
	return jsonResult(withTaskKey(ctx, withDescription(result.task)));
};

export const runLink: ProjectCommand = async (rest, { command, jsonMode, ctx, eventSink }) => {
	const [id, type, target] = rest;
	if (!id || !type || !target) {
		return errorOutput(
			jsonMode,
			'missing arguments',
			`Usage: task ${command} <id> <type> <target-id>
Types: ${ALL_LINK_NAMES.join(', ')} (an inverse name such as blocks acts on the other task)`
		);
	}
	let result: LinkTasksResult;
	try {
		const input = { id, type, target };
		result = command === 'link' ? await linkTasks(ctx, input) : await unlinkTasks(ctx, input);
	} catch (error) {
		return failure(jsonMode, error);
	}
	await deliverEvents(eventSink, result.events);
	return jsonResult(withTaskKey(ctx, withDescription(result.task)));
};

/** Runs a use case that returns events, delivers them once the change is saved, prints the task. */
async function changeOutput(
	ctx: TaskServiceContext,
	jsonMode: boolean,
	eventSink: EventSink,
	useCase: () => Promise<TaskChangeResult>
): Promise<CommandResult> {
	let result: TaskChangeResult;
	try {
		result = await useCase();
	} catch (error) {
		return failure(jsonMode, error);
	}
	await deliverEvents(eventSink, result.events);
	return jsonResult(withTaskKey(ctx, withDescription(result.task)));
}

/** A command taking exactly two positional arguments, running a use case that returns events and printing the task. */
function twoArgsChangeCommand(
	usage: string,
	useCase: (ctx: TaskServiceContext, first: string, second: string) => Promise<TaskChangeResult>
): ProjectCommand {
	return (rest, { jsonMode, ctx, eventSink }) => {
		const [first, second] = rest;
		if (!first || !second) {
			return errorOutput(jsonMode, 'missing arguments', usage);
		}
		return changeOutput(ctx, jsonMode, eventSink, () => useCase(ctx, first, second));
	};
}

export const runSetType = twoArgsChangeCommand('Usage: task set-type <id> <type>', (ctx, id, type) =>
	setType(ctx, { id, type })
);

export const runAddLabel = twoArgsChangeCommand('Usage: task add-label <id> <label>', (ctx, id, label) =>
	addLabel(ctx, { id, label })
);

export const runRemoveLabel = twoArgsChangeCommand('Usage: task remove-label <id> <label>', (ctx, id, label) =>
	removeLabel(ctx, { id, label })
);

export const runSetParent = twoArgsChangeCommand('Usage: task set-parent <id> <parent-id>', (ctx, id, parent) =>
	setParent(ctx, { id, parent })
);

export const runRemoveParent: ProjectCommand = (rest, { jsonMode, ctx, eventSink }) => {
	const id = rest[0];
	if (!id) {
		return errorOutput(jsonMode, 'missing id', 'Usage: task remove-parent <id>');
	}
	return changeOutput(ctx, jsonMode, eventSink, () => removeParent(ctx, { id }));
};

export const runSetMeta: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	const [id, key, value] = rest;
	// An empty value is valid (`task set-meta <id> <key> ""`).
	if (!id || !key || value === undefined) {
		return errorOutput(jsonMode, 'missing arguments', 'Usage: task set-meta <id> <key> <value>');
	}
	return changeOutput(ctx, jsonMode, eventSink, () => setMeta(ctx, { id, key, value }));
};

export const runSetNotBefore: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	const [id, value] = rest;
	const usage = 'Usage: task set-not-before <id> <iso>   (an instant with its time zone, e.g. 2026-12-20T15:40Z)';
	if (!id || value === undefined) return errorOutput(jsonMode, 'missing arguments', usage);
	if (rest.length > 2) return errorOutput(jsonMode, `too many arguments: ${rest.length - 1} given`, usage);
	return changeOutput(ctx, jsonMode, eventSink, () => setMeta(ctx, { id, key: NOT_BEFORE_META_KEY, value }));
};

export const runUnsetNotBefore: ProjectCommand = async (rest, { jsonMode, ctx, eventSink }) => {
	const id = rest[0];
	if (!id) return errorOutput(jsonMode, 'missing id', 'Usage: task unset-not-before <id>');
	return changeOutput(ctx, jsonMode, eventSink, () => unsetMeta(ctx, { id, key: NOT_BEFORE_META_KEY }));
};

export const runUnsetMeta = twoArgsChangeCommand('Usage: task unset-meta <id> <key>', (ctx, id, key) =>
	unsetMeta(ctx, { id, key })
);

export const runUnsetType: ProjectCommand = (rest, { jsonMode, ctx, eventSink }) => {
	const id = rest[0];
	if (!id) {
		return errorOutput(jsonMode, 'missing id', 'Usage: task unset-type <id>');
	}
	return changeOutput(ctx, jsonMode, eventSink, () => unsetType(ctx, { id }));
};

/** `task set-title` / `task set-description`: an id and ONE text argument (quoted); a description may be empty to clear it. */
function textChangeCommand(command: 'set-title' | 'set-description', field: 'title' | 'description'): ProjectCommand {
	const usage = `Usage: task ${command} <id> <text>`;
	return (rest, { jsonMode, ctx, eventSink }) => {
		const [id, text] = rest;
		if (!id || text === undefined) {
			return errorOutput(jsonMode, 'missing arguments', usage);
		}
		if (rest.length > 2) {
			return errorOutput(
				jsonMode,
				`too many arguments: ${rest.length - 1} texts given`,
				`Quote the text: task ${command} ${id} "<text>"`
			);
		}
		return changeOutput(ctx, jsonMode, eventSink, () => setTaskText(ctx, { id, [field]: text }));
	};
}

export const runSetTitle = textChangeCommand('set-title', 'title');
export const runSetDescription = textChangeCommand('set-description', 'description');
