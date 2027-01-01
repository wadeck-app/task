// `task attach <id> <file>[#alt]...`: keeps files with a task (local storage, and allowlist-distribute over it, D57). Parsing and output only: the rules live in task-service.
import { InvalidCommentTextError } from '@wadeck-app/task-core';
import { attachFiles, attachmentViews, taskKeyOnly } from '@wadeck-app/task-service';

import type { ProjectCommand } from '../../cli/parsing/env.js';
import { errorOutput, failure, jsonResult } from '../../cli/io/output.js';
import { readAttachments } from '../../cli/io/readAttachments.js';

export const ATTACH_USAGE =
	'Usage: task attach <id> <file>[#alt]... [--json]\n' +
	'Copies each image (png, jpg, jpeg, gif or webp, at most 10 MB each, at most 10 per call) into the data folder of the project, next to the task (nothing is committed, the project folder is untouched). #alt = alternative text (the file name by default). `task show <id>` lists them with their absolute path. Local storage, or a distributed project over it (every machine must run a current machine and task first).';

export const runAttach: ProjectCommand = async (rest, { jsonMode, ctx }) => {
	const [id, ...specs] = rest;
	if (!id || specs.length === 0) {
		return errorOutput(jsonMode, 'missing task id or file', ATTACH_USAGE);
	}
	const unknown = specs.find(spec => spec.startsWith('--'));
	if (unknown !== undefined) {
		return errorOutput(jsonMode, `unknown flag: ${unknown}`, ATTACH_USAGE);
	}
	try {
		const attachments = readAttachments(specs);
		const { task } = await attachFiles(ctx, { id, attachments });
		const views = attachmentViews(ctx, task);
		const added = views.slice(views.length - attachments.length);
		return jsonMode
			? jsonResult({ taskId: task.id, ...taskKeyOnly(ctx, task), attachments: added })
			: {
					exitCode: 0,
					output: [
						`Attached ${added.length} file(s) to task ${task.id}`,
						...added.map(a => `  ${a.name}${a.alt !== a.name ? ` (alt text: ${a.alt})` : ''}: ${a.path}`),
					].join('\n'),
				};
	} catch (error) {
		return error instanceof InvalidCommentTextError || !(error instanceof Error) || error.name !== 'Error'
			? failure(jsonMode, error)
			: errorOutput(jsonMode, error.message, ATTACH_USAGE);
	}
};
