// Builds a GitHubBackend over a FakeGitHub for tests, with the pieces exposed (client, notices, settings). Test-only.
import type { DeclaredFills, ProjectStatus, ReadNotice } from '../../kinds.js';
import type { FakeGitHub } from '../fake/fakeGitHub.testkit.js';
import { GitHubBackend } from './GitHubBackend.js';
import { GitHubClient } from '../api/githubClient.js';
import type { GitHubClientOptions } from '../api/githubClient.js';
import { parseGitHubOptions } from '../githubOptions.js';
import { createPriorityContext } from '../mapping/githubPriority.js';
import { PriorityResolver } from '../mapping/githubPriorityStorage.js';
import type { GitHubSettings } from '../githubOptions.js';
import { MemoryResponseCache } from '../api/responseCache.js';
import type { ResponseCache } from '../api/responseCache.js';
import type { PriorityContext } from '../mapping/githubPriority.js';
import { StatusMapper } from '../mapping/statusMapping.js';

export const TEST_STATUSES: ProjectStatus[] = [
	{ name: 'backlog', terminal: false, default: true, outcome: undefined },
	{ name: 'in-progress', terminal: false, default: false, outcome: undefined },
	{ name: 'done', terminal: true, default: false, outcome: 'positive' },
];

export const TEST_STATUS_MAP = {
	backlog: { state: 'open' },
	'in-progress': { state: 'open', label: 'status:in-progress' },
	done: { state: 'closed' },
};

/** The statuses of the write tests: two open ones with a label, and three ways to end. */
export const WRITE_STATUSES: ProjectStatus[] = [
	{ name: 'backlog', terminal: false, default: true, outcome: undefined },
	{ name: 'in-progress', terminal: false, default: false, outcome: undefined },
	{ name: 'review', terminal: false, default: false, outcome: undefined },
	{ name: 'done', terminal: true, default: false, outcome: 'positive' },
	{ name: 'cancelled', terminal: true, default: false, outcome: 'negative' },
	{ name: 'duplicate', terminal: true, default: false, outcome: 'negative' },
];

export const WRITE_STATUS_MAP = {
	backlog: { state: 'open' },
	'in-progress': { state: 'open', label: 'status:in-progress' },
	review: { state: 'open', label: 'status:review' },
	done: { state: 'closed' },
	cancelled: { state: 'closed', reason: 'not_planned' },
	duplicate: { state: 'closed', reason: 'duplicate' },
};

/** The priorities the tests give the project unless they say otherwise. */
export const PRIORITIES = ['urgent', 'high', 'medium', 'low'];

export interface TestBackend {
	backend: GitHubBackend;
	client: GitHubClient;
	settings: GitHubSettings;
	resolver: PriorityResolver;
	context: PriorityContext;
	notices: ReadNotice[];
	clock: { ms: number };
	/** The waits the client asked for (spacing between writes, retry-after), instead of really waiting. */
	waits: number[];
}

export function makeGitHubBackend(
	fake: FakeGitHub,
	options: {
		options?: Record<string, unknown>;
		statuses?: ProjectStatus[];
		projectTypes?: string[];
		/** The priorities of the project, highest first. Default: urgent, high, medium, low. */
		priorities?: string[];
		metaFromLabels?: boolean;
		fills?: DeclaredFills;
		/** What the test says the project accepted; the config loader enforces it, the backend only follows the fills. */
		fidelity?: 'strict' | 'degrade';
		client?: Partial<GitHubClientOptions>;
		/** The cache the client AND the priority resolution memory share (default: a new one in memory). */
		cache?: ResponseCache;
	} = {}
): TestBackend {
	const parsed = parseGitHubOptions({
		repo: fake.repo,
		baseUrl: fake.baseUrl,
		tokenEnv: 'GITHUB_TOKEN',
		statusMap: TEST_STATUS_MAP,
		// A TTL of zero: every read revalidates, which exercises the 304 path too.
		cache: { ttlSeconds: 0 },
		// Labels, so that a test does not pay the one request that resolves `auto`; the tests of `auto` and of the field say so.
		priorityStorage: 'label',
		timeoutSeconds: 2,
		...options.options,
	});
	if ('problem' in parsed) throw new Error(`test options are invalid: ${parsed.problem}`);
	const { settings } = parsed;
	const fills = options.fills ?? {};
	const notices: ReadNotice[] = [];
	const cache = options.cache ?? new MemoryResponseCache();
	const waits: number[] = [];
	const clock = { ms: Date.parse('2026-11-08T12:00:00Z') };
	const issueUrl = (number: number): string => `https://github.com/${settings.repo.full}/issues/${number}`;
	const client = new GitHubClient({
		baseUrl: settings.baseUrl,
		token: fake.token,
		repo: settings.repo.full,
		tokenHint: 'the environment variable GITHUB_TOKEN (storage.options.tokenEnv)',
		timeoutMs: settings.timeoutSeconds * 1000,
		cacheTtlMs: settings.cacheTtlSeconds * 1000,
		maxPages: settings.maxPages,
		cache,
		now: () => clock.ms,
		onNotice: notice => notices.push(notice),
		// The tests do not wait: what the client would have waited for is in `waits`.
		writeSpacingMs: 0,
		sleep: ms => {
			waits.push(ms);
			return Promise.resolve();
		},
		...options.client,
	});
	const statuses = options.statuses ?? TEST_STATUSES;
	const seen = new Set<string>();
	const notice = (next: ReadNotice): void => {
		if (seen.has(next.text)) return;
		seen.add(next.text);
		notices.push(next);
	};
	const priorityContext = createPriorityContext(settings.priority, options.priorities ?? PRIORITIES);
	const resolver = new PriorityResolver({
		client,
		settings: settings.priority,
		owner: settings.repo.owner,
		baseUrl: settings.baseUrl,
		context: priorityContext,
		cache,
		notice,
	});
	const backend = new GitHubBackend({
		settings,
		priority: resolver,
		client,
		issueUrl,
		newIssueUrl: `https://github.com/${settings.repo.full}/issues/new`,
		fills,
		map: {
			settings,
			mapper: new StatusMapper(settings.statusMap, statuses, issueUrl),
			metaFromLabels: options.metaFromLabels === true || fills['meta']?.use === 'labels',
			metaFromBlock: fills['meta']?.use === 'body-block',
			projectTypes: options.projectTypes ?? [],
			priority: priorityContext,
			notice,
			issueUrl,
		},
	});
	return { backend, client, settings, resolver, context: priorityContext, notices, clock, waits };
}
