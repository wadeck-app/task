// The order and the starting point of the project numbering, shared by `TaskStore.numberTasks` (which writes) and the dry run that
// prints the plan, so that what is printed is what is written.

/** What the numbering reads of a task: the index entry is enough. */
export interface NumberableTask {
	id: string;
	title: string;
	createdAt: string;
	number?: number;
}

/** One line of the plan: the number the task will get. */
export interface NumberingRow {
	number: number;
	id: string;
	createdAt: string;
	title: string;
}

/** The tasks that have no number, in the order they are numbered: `createdAt`, then id. */
export function numberingOrder<T extends { id: string; createdAt: string; number?: number }>(tasks: readonly T[]): T[] {
	return tasks
		.filter(task => task.number === undefined)
		.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
}

/** The first number to give: the counter of the index, or past the highest number already held (never reuses one). */
export function firstNumberToGive(tasks: readonly { number?: number }[], nextNumber: number | undefined): number {
	return Math.max(nextNumber ?? 1, ...tasks.map(task => (task.number ?? 0) + 1));
}

/**
 * The numbering `TaskStore.numberTasks` would apply to these index entries: one row per task without number, in order. Pure.
 * Not modelled: an entry whose file already holds a number (an interrupted run); it keeps that number when the run is applied.
 */
export function planNumbering(tasks: readonly NumberableTask[], nextNumber: number | undefined): NumberingRow[] {
	let next = firstNumberToGive(tasks, nextNumber);
	return numberingOrder(tasks).map(task => ({
		number: next++,
		id: task.id,
		createdAt: task.createdAt,
		title: task.title,
	}));
}
