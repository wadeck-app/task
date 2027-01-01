// The model of the global Tree page: the types of the `projects` list the module's GET /tree?allProjects=true answers, the name
// filter, the summary line and the remembered choice. No markup: the rendering is in forks/projectTree.tsx.
import { useState } from 'react';
import type { Tone } from '../shared/tones.js';
import { reportOnce } from '../shared/reportOnce.js';

export interface ProjectRowData {
	/** The technical id: the key of the row. Never shown. */
	id: string;
	/** What the row shows as the name of the task (`SHOP-12` with a project key, else the id). */
	taskKey: string;
	title: string;
	titleText?: string;
	status: string;
	tone?: Tone;
	/** Nesting level, 0 for a root task. */
	depth: number;
	href?: string;
}

/** One project of the list. An unreadable one has `readable: false`, `problemText` and no figures. */
export interface ProjectData {
	id: string;
	name: string;
	path?: string;
	readable: boolean;
	/** The page with the whole tree of the project. */
	treeHref: string;
	problemText?: string;
	open?: number;
	total?: number;
	done?: number;
	percent?: number;
	empty?: boolean;
	allDone?: boolean;
	summaryText?: string;
	rows?: ProjectRowData[];
	hiddenCount?: number;
	moreText?: string | null;
}

/** The list a component was given, or an empty one (a prop that is not an array is reported once, never thrown on). */
export function projectList(component: string, value: unknown): ProjectData[] {
	if (Array.isArray(value)) return value as ProjectData[];
	if (value !== undefined && value !== null) {
		reportOnce(`[${component}] "projects" must be a list, got ${typeof value}; nothing is shown.`, 'error');
	}
	return [];
}

/** Case-insensitive "contains" on the name; an empty filter keeps everything. */
export function matchesProject(project: ProjectData, filter: string): boolean {
	const text = filter.trim().toLowerCase();
	return text === '' || project.name.toLowerCase().includes(text);
}

/**
 * A string remembered in localStorage under `key`. It is a user feature (no experiment gate): it always reads and writes.
 * A storage that refuses is reported once and the value lives in memory.
 */
export function useRemembered(key: string): [string, (value: string) => void] {
	const [value, setValue] = useState<string>(() => {
		try {
			return localStorage.getItem(key) ?? '';
		} catch (error) {
			reportOnce(`[task] cannot read "${key}": ${String(error)}. The choice is not remembered.`, 'warn');
			return '';
		}
	});
	const set = (next: string): void => {
		setValue(next);
		try {
			localStorage.setItem(key, next);
		} catch (error) {
			reportOnce(`[task] cannot save "${key}": ${String(error)}. The choice is not remembered.`, 'warn');
		}
	};
	return [value, set];
}

/** The count line of a project: "3 open of 4", "No tasks", "All 5 done"; "cannot be read" for a broken project. */
export function projectSummary(project: ProjectData): string {
	return project.readable ? (project.summaryText ?? '') : 'cannot be read';
}

/** What to tell a user with no project at all: the exact next step (the project CLI owns the registry). */
export const NO_PROJECT_TEXT =
	'No project is registered with the task app-module. Register one with: project add <dir>';
