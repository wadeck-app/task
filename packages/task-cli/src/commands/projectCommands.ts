// The commands that work on an initialized project, by command word.
import type { ProjectCommand } from '../cli/env.js';
import { runAttach } from './AttachCommand.js';
import { runComment, runCommentEdit, runCommentRemove, runComments } from './CommentCommands.js';
import { runDelete } from './DeleteCommand.js';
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
} from './ReadCommands.js';
import {
	runClaim,
	runRelease,
	runSetAssignee,
	runSetPriority,
	runUnsetAssignee,
	runUnsetPriority,
} from './PriorityAssigneeCommands.js';
import { runAssign, runResults } from './DistributeCommands.js';
import { runApply } from './ApplyCommand.js';
import { runNext } from './NextCommand.js';
import { runStatus } from './StatusCommand.js';
import { runType } from './TypeCommand.js';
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
} from './WriteCommands.js';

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
	['claim', runClaim],
	['next', runNext],
	['release', runRelease],
	['find', runFind],
	['labels', runLabels],
	['delete', runDelete],
	['type', runType],
	['status', runStatus],
	['assign', runAssign],
	['apply', runApply],
	['results', runResults],
]);

/** Shown for an unknown command: every command word, including the ones that need no project. */
export const VALID_COMMANDS_HINT =
	'Valid commands: new, list, show, history, set-status, set-type, set-parent, remove-parent, children, parents, tree, link, unlink, links, add-label, remove-label, set-meta, unset-meta, unset-type, set-title, set-description, comment, comments, comment-edit, comment-rm, set-priority, unset-priority, set-assignee, unset-assignee, claim, release, next, find, labels, delete, type, status, assign, apply, distribute, results, strategy, projects, migrate';
