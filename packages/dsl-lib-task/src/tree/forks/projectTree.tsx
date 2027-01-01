/**
 * @fork
 * @upstream none
 * @lacks a project tree of tasks with progress bars and counts per status as plain markup; TreeView has no per-node figures
 * @considered TreeView, Progress, Collapsible
 */
// The rows of one project of ProjectAccordion (the global Tree page). Types and helpers: ../projectTreeModel.ts.
import { Notice, Tooltip } from '@wadeck-app/dsl-ui';
import React from 'react';
import { StatusBadge } from '../../components/properties/forks/StatusBadge.js';
import type { ProjectData } from '../projectTreeModel.js';

/** The rows of one project, indented by depth, each a link to its task; the "N more" line links to the whole tree. */
export function ProjectTreeRows({ project }: { project: ProjectData }): React.ReactElement {
	// The reason and the fix, as the route words them; a long text is clamped behind Show more by Notice.
	if (!project.readable) {
		return <Notice label={project.problemText ?? 'This project cannot be read.'} variant="warning" />;
	}
	const rows = project.rows ?? [];
	return (
		<div data-testid="project-rows">
			<ul className="m-0 list-none divide-y divide-border p-0">
				{rows.map(row => (
					<li key={row.id} data-depth={row.depth}>
						<a
							href={row.href}
							className="flex items-center gap-3 py-1.5 pr-3 no-underline hover:bg-muted-bg"
							style={{ paddingLeft: `${12 + Math.min(row.depth, 10) * 16}px` }}
						>
							<span className="shrink-0 whitespace-nowrap							font-mono text-xs text-muted">{row.taskKey}</span>
							<Tooltip content={row.title} describe={false} shrinkable className="min-w-0 flex-1">
								<span className="min-w-0 flex-1 truncate text-sm text-content">{row.titleText ?? row.title}</span>
							</Tooltip>
							<StatusBadge label={row.status} tone={row.tone} />
						</a>
					</li>
				))}
			</ul>
			{project.moreText ? (
				<a href={project.treeHref} className="block px-3 py-2 text-sm text-primary">
					{project.moreText}
				</a>
			) : null}
		</div>
	);
}
