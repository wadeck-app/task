// `task storage check` for the github storage: what a person needs to know before relying on the project. Each finding is a line
// with its fix; a failed probe is a line, never a throw. Nothing is written: GET only, cache bypassed (a check must see the server).
import {
	BackendAuthError,
	BackendRejectedError,
	BackendLimitError,
	BackendTimeoutError,
	BackendUnreachableError,
	RateLimitedError,
} from '@wadeck-app/task-core';

import type { CheckLine, DeclaredFills, ProjectFacts } from '../kinds.js';
import { FINE_GRAINED_PERMISSIONS_DOC, GITHUB_TOKEN_GUIDE_POINTER, requirementFor } from './credentialRequirements.js';
import type { GitHubCredentialRequirement } from './credentialRequirements.js';
import { priorityLabelsWanted, wantedLabels } from './mapping/githubLabels.js';
import { GitHubHttpError } from './api/githubClient.js';
import type { GitHubClient } from './api/githubClient.js';
import type { GitHubSettings } from './githubOptions.js';
import type { PriorityContext } from './mapping/githubPriority.js';
import type { PriorityResolution, PriorityResolver } from './mapping/githubPriorityStorage.js';

export interface CheckInput {
	client: GitHubClient;
	settings: GitHubSettings;
	project: ProjectFacts;
	/** The page of the repository on GitHub (`https://github.com/acme/shop`), for the fixes. */
	repoUrl: string;
	now: () => number;
	/** Where the token comes from, in words, for the fix. */
	tokenHint: string;
	/** The fills the project declared. */
	fills: DeclaredFills;
	/** Where the priority lives (asked fresh by the check) and the context the readers share. */
	priority: { resolver: PriorityResolver; context: PriorityContext };
	/** The project as `-p` takes it, for the commands the fixes name. */
	projectName: string;
}

interface RepoInfo {
	full_name: string;
	private?: boolean;
	has_issues?: boolean;
	archived?: boolean;
	/** What the token's user may do on the repository (absent for some tokens). */
	permissions?: { admin?: boolean; push?: boolean };
}

interface LabelInfo {
	name: string;
}

interface RateLimits {
	resources?: Record<string, { limit: number; remaining: number; reset: number }>;
}

const DAY_MS = 86_400_000;

function isLoopback(host: string): boolean {
	return host === 'localhost' || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host);
}

/** True when the token would travel in clear text over a network: `http://` to anything but this machine. */
export function sendsTokenInClear(baseUrl: string): boolean {
	const url = new URL(baseUrl);
	return url.protocol === 'http:' && !isLoopback(url.hostname);
}

/** What a row needs, in the words of the token page (and the role of the user, when it is a role). */
function needs(row: GitHubCredentialRequirement): string {
	const role = row.role === undefined ? [] : [`the ${row.role} role`];
	return [...row.fineGrained, ...(row.organization ?? []).map(name => `${name} (organization)`), ...role].join(
		' and '
	);
}

function enabled(row: GitHubCredentialRequirement): CheckLine {
	return { name: row.key, status: 'ok', text: `enabled: ${row.title} (needs ${needs(row)}) [${row.probe.request}]` };
}

/** A row that only a real change could prove: never a warning, the first real use reports it. */
function notTested(row: GitHubCredentialRequirement, why: string): CheckLine {
	return { name: row.key, status: 'ok', text: `not tested (${why}); needs ${needs(row)}: ${row.title}` };
}

/** A capability the token (or its user) cannot use: a warning, an error for a row without which nothing works. */
function disabled(row: GitHubCredentialRequirement, missing: string, fix: string): CheckLine {
	return {
		name: row.key,
		status: row.required ? 'error' : 'warn',
		text: `disabled (missing ${missing}): ${row.title}`,
		fix,
	};
}

/** The line a failed probe becomes. With a `row`, a refused permission is that row disabled. */
function failureLine(name: string, error: unknown, input: CheckInput, row?: GitHubCredentialRequirement): CheckLine {
	if (row !== undefined && error instanceof BackendAuthError && error.reason === 'forbidden') {
		return disabled(row, row.fineGrained.join(', '), error.hint);
	}
	if (error instanceof BackendUnreachableError || error instanceof BackendTimeoutError) {
		return { name: 'reachable', status: 'error', text: error.message, fix: error.hint };
	}
	if (error instanceof BackendAuthError) {
		// A refused token is the `auth` finding; a missing permission belongs to the probe that needed it.
		return {
			name: error.reason === 'forbidden' ? name : 'auth',
			status: 'error',
			text: error.message,
			fix: error.hint,
		};
	}
	if (error instanceof RateLimitedError) {
		return { name: 'limits', status: 'error', text: error.message, fix: error.hint };
	}
	if (error instanceof BackendLimitError) {
		return { name, status: 'error', text: error.message, fix: error.hint };
	}
	if (error instanceof GitHubHttpError && error.status === 404) {
		return {
			name: 'repo',
			status: 'error',
			text: `${input.settings.repo.full} was not found, or this token cannot see it`,
			fix: `Check storage.options.repo (owner/name) in the project config, and that the token's repository access includes ${input.settings.repo.full} (GitHub answers 404 for a private repository the token cannot see). It is read from ${input.tokenHint}. ${GITHUB_TOKEN_GUIDE_POINTER}`,
		};
	}
	if (error instanceof GitHubHttpError && error.status === 410) {
		return {
			name: 'issues',
			status: 'error',
			text: `Issues are disabled on ${input.settings.repo.full}`,
			fix: `Enable Issues in the repository settings: ${input.repoUrl}/settings`,
		};
	}
	return {
		name,
		status: 'error',
		text: error instanceof Error ? error.message : String(error),
		fix: 'Run the command again; if it keeps failing, task cli logs shows the cause',
	};
}

function expiryLine(expires: string | undefined, now: number): CheckLine {
	if (expires === undefined) {
		return {
			name: 'expiry',
			status: 'ok',
			text: 'GitHub reports no expiry date for this token (a classic token, or one that does not expire)',
		};
	}
	const at = Date.parse(expires.replace(' UTC', 'Z').replace(' ', 'T'));
	if (Number.isNaN(at)) return { name: 'expiry', status: 'ok', text: `the token expires ${expires}` };
	const days = Math.ceil((at - now) / DAY_MS);
	if (days <= 0) {
		return {
			name: 'expiry',
			status: 'error',
			text: `the token expired on ${expires}`,
			fix: `Create a new fine-grained token with the same permissions and put it where the config points. ${GITHUB_TOKEN_GUIDE_POINTER}`,
		};
	}
	if (days <= 7) {
		return {
			name: 'expiry',
			status: 'warn',
			text: `the token expires in ${days} day${days === 1 ? '' : 's'} (${expires})`,
			fix: 'Create its replacement before then: every command on this project fails once it expires',
		};
	}
	return { name: 'expiry', status: 'ok', text: `the token expires ${expires} (${days} days)` };
}

function describeMap(settings: GitHubSettings): string {
	return Object.entries(settings.statusMap)
		.map(([status, rule]) => {
			const reason = rule.reason === undefined ? '' : ` (${rule.reason})`;
			return `${status} = ${rule.state}${reason}${rule.label === undefined ? '' : ` + ${rule.label}`}`;
		})
		.join('; ');
}

/**
 * The `write` row. No write is sent to find out: the flag `permissions.push` of the repository answer is the role of the USER, so
 * `false` proves the writes fail, `true` proves nothing about a fine-grained token weaker than its user (not tested).
 */
function writeLine(repo: RepoInfo, input: CheckInput): CheckLine {
	const row = requirementFor('write');
	const push = repo.permissions?.push;
	if (push === false) {
		return disabled(
			row,
			`${row.fineGrained.join(', ')}; the repository reports push: false`,
			`Give the token Issues: Read and write on ${input.settings.repo.full} (Settings > Developer settings > Personal access tokens > Fine-grained tokens > the token > Repository permissions), or use the token of a user who can write there, then run this check again. Reads work, every write will fail. It is read from ${input.tokenHint}. Details: ${FINE_GRAINED_PERMISSIONS_DOC}`
		);
	}
	return notTested(
		row,
		push === true
			? 'the check never changes data; the repository reports push: true for this user'
			: 'the check never changes data; the repository answer has no permissions flag for this token'
	);
}

/** The `delete` row, relevant only with `fills.delete: hard`: the user of the token must administer the repository. */
function deleteLine(repo: RepoInfo, input: CheckInput): CheckLine {
	const row = requirementFor('delete');
	if (input.fills['delete']?.use !== 'hard') {
		return {
			name: row.key,
			status: 'ok',
			text: `not used: fills.delete: hard is not declared; it would need ${needs(row)}: ${row.title}`,
		};
	}
	const admin = repo.permissions?.admin;
	if (admin === false) {
		return disabled(
			row,
			`the ${row.role} role; the repository reports admin: false`,
			'Use the token of an administrator, or declare "delete: { use: tombstone, fidelity: degrade }" in storage.options.fills (the issue is closed and hidden instead of deleted)'
		);
	}
	return admin === true
		? enabled(row)
		: notTested(row, 'the repository answer has no permissions flag for this token');
}

/**
 * What a write costs and risks. Writes go one at a time, at least writeSpacingSeconds apart; GitHub has no conditional write, so a
 * change made by someone else in the second between our read and our write can be overwritten.
 */
function writesLine(input: CheckInput): CheckLine {
	const { settings } = input;
	const quota = input.client.rateLimit('core');
	const left = quota === undefined ? '' : ` (${quota.remaining} of ${quota.limit} requests left this hour)`;
	const budget = `a write is sent one at a time, ${settings.writeSpacingSeconds} s apart, and costs one request of the hourly quota${left}; optimistic, not atomic: GitHub has no conditional write, so a change made on GitHub in the second between the read and the write can be overwritten; for a claim, the last write wins; a worker that reads back after the winner's write is told, the first writer is not: a dispatcher needing a hard guarantee keeps its own lock`;
	return { name: 'writes', status: 'ok', text: budget };
}

/** Where the priority lives, asked to GitHub (never from the memory of another process). A failure is a line, not a stop. */
async function resolvePriority(input: CheckInput): Promise<PriorityResolution | Error> {
	try {
		return await input.priority.resolver.resolve({ fresh: true });
	} catch (error) {
		input.priority.context.storage = 'label';
		return error instanceof Error ? error : new Error(String(error));
	}
}

/** `priority` (where it lives and why) and `issue-fields` (the organization permission the definitions need). */
function priorityLines(resolution: PriorityResolution | Error, input: CheckInput): CheckLine[] {
	const row = requirementFor('issue-fields');
	if (resolution instanceof Error) {
		const error = resolution;
		return [
			{
				name: 'priority',
				status: 'error',
				text: error.message,
				fix:
					error instanceof BackendRejectedError || error instanceof BackendAuthError
						? error.hint
						: 'Run the command again; if it keeps failing, task cli logs shows the cause',
			},
		];
	}
	const where =
		resolution.storage === 'field'
			? `the issue field "${resolution.field?.name ?? input.settings.priority.fieldName}" (id ${resolution.field?.id ?? '?'})`
			: `labels ${input.settings.priority.prefix}<name>`;
	const lines: CheckLine[] = [
		{
			name: 'priority',
			status: resolution.fix !== undefined && resolution.definitions.kind === 'forbidden' ? 'warn' : 'ok',
			text: `stored in ${where}: ${resolution.reason}`,
			...(resolution.fix === undefined ? {} : { fix: resolution.fix }),
		},
	];
	const { definitions } = resolution;
	if (definitions.kind === 'not-read') {
		lines.push(notTested(row, definitions.why));
	} else if (definitions.kind === 'forbidden') {
		lines.push(
			disabled(
				row,
				row.organization!.join(', '),
				`Give the token the organization permission "Issue fields: Read" (GitHub says: ${definitions.accepted ?? 'issue_fields=read'}; the wording of the token page is unverified), or set storage.options.priorityFieldId. Until then the priority is stored in labels. ${input.tokenHint}`
			)
		);
	} else if (definitions.kind === 'not-found') {
		lines.push(
			notTested(row, `${input.settings.repo.owner} has no issue fields (not an organization, or none enabled)`)
		);
	} else if (definitions.kind === 'unreadable') {
		lines.push({ name: row.key, status: 'warn', text: `the issue fields could not be read: ${definitions.why}` });
	} else {
		lines.push(enabled(row));
	}
	return lines;
}

/** The lines of `task storage check` for a github project. */
export async function checkGitHub(input: CheckInput): Promise<CheckLine[]> {
	const { client, settings, project } = input;
	const repoPath = `/repos/${settings.repo.full}`;
	const lines: CheckLine[] = [];
	const host = new URL(settings.baseUrl).host;

	let repo: RepoInfo;
	try {
		repo = (await client.get<RepoInfo>(repoPath, { cache: false })).body;
	} catch (error) {
		return [failureLine('repo', error, input)];
	}
	lines.push(
		{ name: 'reachable', status: 'ok', text: `${host} answered` },
		{ name: 'auth', status: 'ok', text: 'the token is accepted' },
		enabled(requirementFor('metadata')),
		{
			name: 'repo',
			status: repo.archived === true ? 'warn' : 'ok',
			text: `${repo.full_name} (${repo.private === true ? 'private' : 'public'}${repo.archived === true ? ', archived' : ''})`,
			...(repo.archived === true
				? { fix: 'An archived repository is read-only on GitHub too; nothing to do for reads' }
				: {}),
		},
		expiryLine(client.tokenExpiresAt(), input.now())
	);
	if (sendsTokenInClear(settings.baseUrl)) {
		lines.push({
			name: 'security',
			status: 'warn',
			text: `plain HTTP to ${host}: the token travels in clear`,
			fix: 'Use an https:// baseUrl',
		});
	}

	if (repo.has_issues === false) {
		lines.push(failureLine('issues', new GitHubHttpError(410, repoPath, 'disabled', 'disabled'), input));
		return lines;
	}
	let first: number | undefined;
	try {
		const answer = await client.get<Array<{ number: number; pull_request?: unknown }>>(`${repoPath}/issues`, {
			query: { per_page: 5, state: 'all' },
			cache: false,
		});
		first = answer.body.find(issue => issue.pull_request === undefined || issue.pull_request === null)?.number;
		lines.push(enabled(requirementFor('read')));
	} catch (error) {
		lines.push(failureLine('issues', error, input, requirementFor('read')));
		return lines;
	}

	try {
		const limits = (await client.get<RateLimits>('/rate_limit', { cache: false })).body.resources ?? {};
		const core = limits['core'];
		const search = limits['search'];
		if (core !== undefined) {
			const resets = new Date(core.reset * 1000).toISOString();
			const low = core.remaining <= Math.max(50, core.limit * 0.05);
			lines.push({
				name: 'limits',
				status: low ? 'warn' : 'ok',
				text: `${core.remaining} of ${core.limit} requests left this hour (resets ${resets})${
					search === undefined ? '' : `; search ${search.remaining} of ${search.limit} per minute`
				}`,
				...(low
					? {
							fix: `Wait until ${resets}, or use a token with a larger quota; every read is cached and revalidated (a 304 costs nothing)`,
						}
					: {}),
			});
		}
	} catch (error) {
		lines.push(failureLine('limits', error, input));
	}

	lines.push({
		name: 'statuses',
		status: 'ok',
		text: `${Object.keys(settings.statusMap).length} statuses mapped: ${describeMap(settings)}`,
	});

	const resolution = await resolvePriority(input);
	lines.push(...priorityLines(resolution, input));

	const wanted = wantedLabels(
		settings,
		project.types,
		input.fills,
		!(resolution instanceof Error) && resolution.storage === 'label'
			? priorityLabelsWanted(input.priority.context)
			: []
	).map(label => label.name);
	if (wanted.length > 0) {
		try {
			const present = await client.getAll<LabelInfo>(`${repoPath}/labels`, {
				query: { per_page: settings.pageSize },
				cache: false,
			});
			const known = new Set(present.items.map(label => label.name.toLowerCase()));
			const missing = wanted.filter(label => !known.has(label.toLowerCase()));
			lines.push(
				missing.length === 0
					? {
							name: 'labels',
							status: 'ok',
							text: `the ${wanted.length} labels the mapping uses exist (${wanted.join(', ')})`,
						}
					: {
							name: 'labels',
							status: 'warn',
							text: `${missing.length} of the ${wanted.length} labels the mapping uses do not exist yet: ${missing.join(', ')}`,
							fix: `Reading works without them, and a write creates the label it needs the first time it uses it. Create them all now, with a colour and a description, with: task labels sync -p ${input.projectName} (add --dry-run to see first). Missing: ${missing.join(', ')}`,
						}
			);
		} catch (error) {
			lines.push(failureLine('labels', error, input, requirementFor('labels')));
		}
	}
	lines.push(notTested(requirementFor('labels-write'), 'cannot be probed without changing data'));

	if (first === undefined) {
		lines.push({
			name: 'hierarchy',
			status: 'ok',
			text: 'no issue yet to probe sub-issues and dependencies with; they are probed once the repository has one',
		});
	} else {
		for (const [name, path, what, effect] of [
			['hierarchy', 'sub_issues', 'sub-issues', 'every task reads as a root task'],
			['dependencies', 'dependencies/blocked_by', 'issue dependencies', 'blockedBy links read as none'],
		] as const) {
			try {
				const probe = await client.get(`${repoPath}/issues/${first}/${path}`, {
					query: { per_page: 1 },
					cache: false,
					allowNotFound: true,
				});
				lines.push(
					probe.status === 404
						? {
								name,
								status: 'warn',
								text: `${what} are not available on ${host}: ${effect}`,
								fix: `${what} need github.com or a GitHub Enterprise Server version that has them; nothing to configure`,
							}
						: {
								name,
								status: 'ok',
								text: `${what} are readable${name === 'hierarchy' ? ' (GitHub allows 8 levels, 100 per parent)' : ''}`,
							}
				);
			} catch (error) {
				lines.push(failureLine(name, error, input));
			}
		}
	}

	lines.push(
		{
			name: 'search',
			status: 'ok',
			text: 'native Search API: 30 requests a minute, a new issue is searchable after a few seconds (not read-your-writes); find and tree read the full list, which is exact',
		},
		writeLine(repo, input),
		deleteLine(repo, input),
		writesLine(input)
	);
	return lines;
}
