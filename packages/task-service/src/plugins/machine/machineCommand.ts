// The command line this transport asks `machine run` to execute on the peer, and everything that is checked BEFORE one is built.
//
// `machine run <peer> -- <command>` carries ONE string of printable ASCII (0x20-0x7e, at most 2048 characters) that the peer hands,
// unescaped, to a shell (`sh -c`, `cmd /d /s /c`, `powershell -EncodedCommand`). So the two names that end up in the command line (the
// peer, the project on the peer) are checked against a strict alphabet here, in the config validation AND again when the command is
// built: a name that could add a word, a quote, a redirect or a second command is refused before any process starts. The request
// itself (a task title, a comment) never goes through the command line: it travels on stdin.
import { BackendRejectedError } from '@wadeck-app/task-core';

import type { TransportAllowEntry } from '../kinds.js';

/** A machine reference as `machine` accepts it (name, alias, uuid or prefix): starts with a letter or digit, so it can never read as a flag. */
export const PEER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** The project on the peer, by name or id. No space: the peer's shell would split it into several words. */
export const PROJECT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const MACHINE_SHELLS = ['cmd', 'ps', 'bash', 'sh'] as const;
export type MachineShell = (typeof MACHINE_SHELLS)[number];
/** The longest command `machine run` accepts. */
export const COMMAND_MAX_LENGTH = 2048;
/**
 * The most bytes (UTF-8) of input this transport sends: the entry of the allow list declares `--stdin-max 64k` (machine's default;
 * its ceiling is 512k, spec stdin-input.md in the machine repo, decision 114). Kept at 64k on purpose: raising it needs the entry of every
 * peer raised too.
 */
export const MACHINE_INPUT_MAX_BYTES = 64 * 1024;

/** The problem with a peer name as a sentence (starting with what is wrong), or undefined. */
export function peerProblem(value: unknown): string | undefined {
	if (typeof value !== 'string' || value === '') {
		return 'must be the name, alias or id of a machine known to the machine CLI (machine list shows them)';
	}
	if (!PEER_PATTERN.test(value)) {
		return `${JSON.stringify(value)} is not a machine reference: letters, digits, dots, underscores and hyphens only (up to 64), starting with a letter or a digit`;
	}
	return undefined;
}

/** The problem with a project reference as a sentence, or undefined. */
export function projectProblem(value: unknown): string | undefined {
	if (typeof value !== 'string' || value === '') {
		return 'must be the name or the id of the project on the peer (project list there shows them)';
	}
	if (!PROJECT_PATTERN.test(value)) {
		return `${JSON.stringify(value)} cannot be put in a command line: letters, digits, dots, underscores and hyphens only (up to 64), starting with a letter or a digit; a project whose name has other characters is reached by its id`;
	}
	return undefined;
}

/**
 * The command the peer runs: one process answers one request. Throws a BackendRejectedError when the project name is not safe or the
 * line is not printable ASCII of at most {@link COMMAND_MAX_LENGTH} characters (nothing is sent in that case).
 */
export function serveCommand(project: string): string {
	const problem = projectProblem(project);
	if (problem !== undefined) {
		throw new BackendRejectedError(
			'remote',
			'machine run',
			`the project name ${problem}`,
			'Fix transport.options.project in the config.yml of this project (the project as the peer knows it), then run: task strategy check'
		);
	}
	const command = `task serve -p ${project} --stdio`;
	if (command.length > COMMAND_MAX_LENGTH || !/^[\x20-\x7e]+$/.test(command)) {
		throw new BackendRejectedError(
			'remote',
			'machine run',
			'the command line for the peer is not printable ASCII of at most 2048 characters',
			'Use a shorter project name or its id in transport.options.project'
		);
	}
	return command;
}

/**
 * The input declaration this transport sends with EVERY `machine run` (machine 2026.11.29-248 and later): the RULE of the input, signed
 * with the request, shown in the held request and used verbatim for the `machine admin allow` line it suggests (never derived from the
 * payload). JSON because the stdio envelope is JSON, `utf8-text` because a task text is free text (accents, quotes, line feeds), 64k
 * = {@link MACHINE_INPUT_MAX_BYTES}. Harmless when the command is already allowed (the declaration must stay inside the entry).
 */
export const INPUT_DECLARATION_ARGS: readonly string[] = [
	'--stdin-format',
	'json',
	'--stdin-chars',
	'utf8-text',
	'--stdin-max',
	'64k',
];

/** How long `task strategy check` waits for the admin of the peer to approve a request that is not allowed yet (`machine run --wait`: 10 s to 60 min). */
export const APPROVAL_WAIT_DEFAULT_SECONDS = 120;
export const APPROVAL_WAIT_MIN_SECONDS = 10;
export const APPROVAL_WAIT_MAX_SECONDS = 3600;
/** The longest `--why` text `machine run` takes (printable ASCII). */
export const WHY_MAX_LENGTH = 200;

/** The problem with `approvalWaitSeconds` as a sentence, or undefined. */
export function approvalWaitProblem(value: unknown): string | undefined {
	if (
		typeof value !== 'number' ||
		!Number.isInteger(value) ||
		value < APPROVAL_WAIT_MIN_SECONDS ||
		value > APPROVAL_WAIT_MAX_SECONDS
	) {
		return `must be a whole number of seconds from ${APPROVAL_WAIT_MIN_SECONDS} to ${APPROVAL_WAIT_MAX_SECONDS} (default ${APPROVAL_WAIT_DEFAULT_SECONDS}), found ${JSON.stringify(value) ?? String(value)}`;
	}
	return undefined;
}

/**
 * What the admin reads in the held request (`machine run --why`, printable ASCII, at most 200 characters): built from the validated project
 * name only, never from the content of a request. Throws like {@link serveCommand} for an unsafe project.
 */
export function approvalWhy(project: string): string {
	serveCommand(project);
	const why = `task serve for project ${project}: task strategy check`;
	if (why.length > WHY_MAX_LENGTH || !/^[\x20-\x7e]+$/.test(why)) {
		throw new BackendRejectedError(
			'remote',
			'machine run',
			'the reason sent with the access request is not printable ASCII of at most 200 characters',
			'Use a shorter project name or its id in transport.options.project'
		);
	}
	return why;
}

/**
 * The command of the allow entry as a TYPED TEMPLATE: `<p:name>` is a name of at most 64 characters (letters, digits, `_`, inner `-`),
 * `<p:name(dot)>` adds inner single dots (machine admin allow --help). One entry then covers every project of the peer, whatever its name
 * or id. The check of the real command is {@link serveCommand}.
 */
export function serveTemplate(project: string): string {
	return `task serve -p ${project.includes('.') ? '<p:name(dot)>' : '<p:name>'} --stdio`;
}

/**
 * What the admin of the peer allows once, so that this transport can run: ONE typed entry for `task serve -p <name> --stdio` (every
 * project of the peer) with the input it declares: JSON, at most 64k (`--stdin-max`), and the character family of the text
 * (`--stdin-chars utf8-text`: ANY text, accents and line feeds included; `--stdin json` adds the JSON structure characters by itself).
 * `<peer>` is the reference the user wrote; the shell defaults to `sh` (machine's default). Throws like {@link serveCommand} for an
 * unsafe project. Structured form (`task strategy allow-entries`); the hint of a refusal uses {@link allowEntryText}.
 */
export function machineAllowEntry(peer: string, project: string, shell: MachineShell | undefined): TransportAllowEntry {
	// Validates the project name: an entry is never produced for a name that could not run.
	serveCommand(project);
	const effectiveShell = shell ?? 'sh';
	const text = serveTemplate(project);
	return {
		peer,
		shell: effectiveShell,
		text,
		why: 'serve the remote project',
		stdin: { format: 'json', chars: ['utf8-text'], max: '64k' },
		adminCommand: `machine admin allow ${peer} --shell ${effectiveShell} --stdin json --stdin-chars utf8-text --stdin-max 64k -- "${text}"`,
	};
}

/** The one-line admin command printed in the hint of a refusal (see {@link machineAllowEntry} for the structured form). */
export function allowEntryText(peer: string, project: string, shell: MachineShell | undefined): string {
	// Validates the project name: an entry is never printed for a name that could not run.
	serveCommand(project);
	return `machine admin allow ${peer}${shell === undefined ? '' : ` --shell ${shell}`} --stdin json --stdin-max 64k --stdin-chars utf8-text -- "${serveTemplate(project)}"`;
}
