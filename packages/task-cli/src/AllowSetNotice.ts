// The one line `task cli register` and `task cli update` print when a registered project uses the machine transport: the peer of such a
// project must allow `task serve` once, and nothing else tells the user. Computed locally (registry and config files): no network, no
// peer, no machine CLI. The allow set is OFFERED here, never submitted by task.
import { listMachineProjects } from '@wadeck-app/task-service';
import type { MachineProjectsReport } from '@wadeck-app/task-service';

export type MachineProjectsReader = () => MachineProjectsReport;

/** The registry projects that use the machine transport; a registry or config that cannot be read is said, never swallowed. */
export function readMachineProjects(read: MachineProjectsReader = () => listMachineProjects()): MachineProjectsReport {
	try {
		return read();
	} catch (error) {
		return {
			projects: [],
			unreadable: [],
			registryProblem: error instanceof Error ? error.message : String(error),
		};
	}
}

function quoted(name: string): string {
	return /^[\w.-]+$/.test(name) ? name : `"${name.replaceAll('"', '\\"')}"`;
}

/** The notice, or undefined when no project needs an allow entry (and the registry could be read). */
export function allowSetNotice(report: MachineProjectsReport): string | undefined {
	const [first] = report.projects;
	// a project whose config cannot be read may need an entry too: named, never dropped
	const unreadable =
		report.unreadable.length === 0
			? ''
			: ` ${report.unreadable.length} project${report.unreadable.length === 1 ? '' : 's'} could not be read (${report.unreadable.map(item => `${item.name}: ${item.reason}`).join('; ')}): run task strategy check -p <project> to see why.`;
	if (first === undefined) {
		if (report.registryProblem !== null) {
			return `allow set: the machine-transport projects could not be listed (${report.registryProblem}); once fixed, run: task cli register${unreadable}`;
		}
		return unreadable === '' ? undefined : `allow set:${unreadable}`;
	}
	const count = report.projects.length;
	return `${count} project${count === 1 ? '' : 's'} use${count === 1 ? 's' : ''} the machine transport: run task strategy allow-entries -p ${quoted(first.name)} once per peer to see the allow entry to sign (one entry per peer covers all projects).${unreadable}`;
}

/** The `allowSet` of the `--json` answers: the projects, and the ones that could not be read (never dropped silently). */
export function allowSetJson(report: MachineProjectsReport): {
	projects: MachineProjectsReport['projects'];
	unreadable: MachineProjectsReport['unreadable'];
	registryProblem: string | null;
} {
	return { projects: report.projects, unreadable: report.unreadable, registryProblem: report.registryProblem };
}
