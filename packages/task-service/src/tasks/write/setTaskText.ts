import { projectEnv, type TaskServiceContext } from '../../context/context.js';
import { InvalidTaskTextError } from '../../errors.js';
import type { TaskEvent } from '../../events/events.js';
import { ownEvents } from '../shared/publisher.js';
import { plain } from '../shared/plainRecord.js';
import { taskKeyField } from '../shared/taskKey.js';
import type { TaskChangeResult } from './taskFields.js';
import { taskDescription } from '../shared/taskText.js';

export interface SetTaskTextInput {
	/** Task id or unambiguous prefix. */
	id: string;
	/** New headline; must not be blank. */
	title?: string;
	/** New body. Empty clears it: the body is the title again. */
	description?: string;
}

/**
 * Edits the title and/or the description of a task. One `onTaskTextChanged` per field that really changed (title first):
 * for the description, `oldValue` is absent when the task had no description of its own and `newValue` is empty when it was cleared.
 * A title change rewrites the index entry. Setting a description equal to the title is the same as having none.
 */
export async function setTaskText(ctx: TaskServiceContext, input: SetTaskTextInput): Promise<TaskChangeResult> {
	if (input.title === undefined && input.description === undefined) {
		throw new InvalidTaskTextError(
			'nothing to change: give a title and/or a description',
			'Use: task set-title <id> <text> or task set-description <id> <text>'
		);
	}
	if (input.title !== undefined && input.title.trim() === '') {
		throw new InvalidTaskTextError(
			'a title cannot be blank',
			'Give the new title, or use set-description to change the body only.'
		);
	}
	// The fields are enough to decide what changes; the whole record is read only when nothing is written (it is then the answer).
	const before = await ctx.store.resolve(input.id);
	const title = input.title !== undefined && input.title !== before.title ? input.title : undefined;
	// The record as it will be once the title is written (a description equal to the new title is dropped by the storage).
	const current =
		title === undefined
			? before
			: { title, description: before.description === title ? undefined : before.description };
	let description: string | undefined;
	if (input.description !== undefined) {
		const wanted = input.description.trim() === '' ? '' : input.description;
		if ((wanted === '' ? current.title : wanted) !== taskDescription(current)) description = wanted;
	}
	if (title === undefined && description === undefined) {
		return { task: plain(await ctx.store.get(before.id)), events: [] };
	}
	const written = await ctx.store.setText(before.id, {
		...(title === undefined ? {} : { title }),
		...(description === undefined ? {} : { description }),
	});
	const task = plain(written);
	const changed = (field: 'title' | 'description', oldValue: string | undefined, newValue: string): TaskEvent => ({
		name: 'onTaskTextChanged',
		payload: { taskId: task.id, ...taskKeyField(ctx, task), field, oldValue, newValue, ...projectEnv(ctx) },
	});
	const events: TaskEvent[] = [
		...(title === undefined ? [] : [changed('title', before.title, title)]),
		...(description === undefined ? [] : [changed('description', current.description, description)]),
	];
	return { task, events: ownEvents(written, events) };
}
