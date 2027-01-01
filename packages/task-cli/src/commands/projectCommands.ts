// The commands that work on an initialized project, by command word.
import type { ProjectCommand } from '../cli/parsing/env.js';
import { runAttach } from './tasks/AttachCommand.js';
import { runComment, runCommentEdit, runCommentRemove, runComments } from './tasks/CommentCommands.js';
import { runDelete } from './tasks/DeleteCommand.js';
import { runConfig } from './storage/DistributedCommands.js';
import {
	runChildren,
	runFind,
	runHistory,
	runLabels,
	runLinks,
	runList,
	runParents,
	runShow,
	runTree,
} from './tasks/ReadCommands.js';
import {
	runSetAssignee,
	runSetPriority,
	runUnsetAssignee,
	runUnsetPriority,
} from './tasks/PriorityAssigneeCommands.js';
import { runNext } from './tasks/NextCommand.js';
import { runStatus } from './tasks/StatusCommand.js';
import { runType } from './tasks/TypeCommand.js';
import {
	runAddLabel,
	runLink,
	runNew,
	runRemoveLabel,
	runRemoveParent,
	runSetDescription,
	runSetMeta,
	runSetNotBefore,
	runUnsetNotBefore,
	runSetParent,
	runSetStatus,
	runSetTitle,
	runSetType,
	runUnsetMeta,
	runUnsetType,
} from './tasks/WriteCommands.js';

export const PROJECT_COMMANDS: ReadonlyMap<string, ProjectCommand> = new Map<string, ProjectCommand>([
	['new', runNew],
	['list', runList],
	['show', runShow],
	['attach', runAttach],
	['history', runHistory],
	['set-status', runSetStatus],
	['link', runLink],
	['unlink', runLink],
	['links', runLinks],
	['set-type', runSetType],
	['add-label', runAddLabel],
	['remove-label', runRemoveLabel],
	['set-parent', runSetParent],
	['remove-parent', runRemoveParent],
	['children', runChildren],
	['parents', runParents],
	['tree', runTree],
	['set-meta', runSetMeta],
	['set-not-before', runSetNotBefore],
	['unset-not-before', runUnsetNotBefore],
	['unset-meta', runUnsetMeta],
	['unset-type', runUnsetType],
	['set-title', runSetTitle],
	['set-description', runSetDescription],
	['comment', runComment],
	['comments', runComments],
	['comment-edit', runCommentEdit],
	['comment-rm', runCommentRemove],
	['set-priority', runSetPriority],
	['unset-priority', runUnsetPriority],
	['set-assignee', runSetAssignee],
	['unset-assignee', runUnsetAssignee],
	['next', runNext],
	['find', runFind],
	['labels', runLabels],
	['delete', runDelete],
	['config', runConfig],
	['type', runType],
	['status', runStatus],
]);

/** Shown for an unknown command: every command word, including the ones that need no project. */
export const VALID_COMMANDS_HINT =
	'Valid commands: new, list, show, history, set-status, set-type, set-parent, remove-parent, children, parents, tree, link, unlink, links, add-label, remove-label, set-meta, unset-meta, unset-type, set-title, set-description, comment, comments, comment-edit, comment-rm, set-priority, unset-priority, set-assignee, unset-assignee, next, find, labels, delete, type, status, storage, config, projects, migrate';
