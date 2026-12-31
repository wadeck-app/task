// Priority, assignee and claim: the value rules and the claim decision, shared by the store and by every backend.
// Pure: no clock (callers pass `now`), no file.
import { TaskConflictError } from '../errors.js';
import { formatDuration } from '../formatDuration.js';
import { probeHolderProcess, sameHolderMachine } from '../holder/holderProcess.js';
import type { HolderProbe } from '../holder/holderProcess.js';

/** A priority is at most this many characters (after trimming). */
export const PRIORITY_MAX = 50;
/** An assignee is at most this many characters (after trimming). */
export const ASSIGNEE_MAX = 100;
/** The longest requester of a task, in characters. */
export const REQUESTER_MAX = 80;
/** The metadata key that holds the requester of a task. */
export const REQUESTER_META_KEY = 'requester';
/** The metadata key that holds the "not before" instant of a task (ISO 8601, UTC). */
export const NOT_BEFORE_META_KEY = 'notBefore';

/** A write carried `expected` and the stored assignee is something else: nothing was written. */
export class AssigneeExpectationError extends TaskConflictError {
	readonly hint: string;

	constructor(
		readonly taskId: string,
		readonly expected: string | null,
		readonly actual: string | null
	) {
		const name = (value: string | null): string => (value === null ? 'nobody' : `"${value}"`);
		super(
			`task ${taskId} is assigned to ${name(actual)}, not to ${name(expected)} as expected: nothing was changed`
		);
		this.name = 'AssigneeExpectationError';
		this.hint = `Read it again (task show ${taskId}), then repeat with --expected <name> or --expected-none matching what it holds now.`;
	}
}

/**
 * The rule of `expected` on set-assignee, for every storage: absent = no condition; the target already stored = done (never stale);
 * else the stored assignee must equal `expected` (`null`: nobody).
 */
export function checkAssigneeExpectation(
	taskId: string,
	stored: string | undefined,
	assignee: string,
	expected: string | null | undefined
): void {
	if (expected === undefined || stored === normalizeAssignee(assignee)) return;
	const wanted = expected === null ? null : normalizeAssignee(expected);
	if ((stored ?? null) !== wanted) {
		throw new AssigneeExpectationError(taskId, wanted, stored ?? null);
	}
}

/** Which input was refused. */
export type TaskFieldName = 'priority' | 'assignee' | 'lease' | 'holder';

/** A priority, assignee or lease the caller gave is not acceptable. Nothing was written. */
export class InvalidTaskFieldError extends Error {
	/**
	 * `field` is a {@link TaskFieldName} for every error this build raises; it is a plain string because the one decoded from the wire
	 * keeps the name a newer server sent, verbatim.
	 */
	constructor(
		readonly field: TaskFieldName | (string & {}),
		message: string,
		readonly hint: string
	) {
		super(message);
		this.name = 'InvalidTaskFieldError';
	}
}

/** The priority is not in the list the project allows. `validPriorities` are the allowed ones, in configured order. */
export class UnknownPriorityError extends InvalidTaskFieldError {
	constructor(
		readonly priority: string,
		readonly validPriorities: readonly string[]
	) {
		super(
			'priority',
			`unknown priority "${priority}". Valid priorities: ${validPriorities.join(', ')}`,
			`Use one of: ${validPriorities.join(', ')}.`
		);
		this.name = 'UnknownPriorityError';
	}
}

/**
 * The task is claimed and the claim cannot be taken: by someone else with a live lease (`ownLease` false), or by the same
 * name without `renew` (`ownLease` true). `remainingMs` is the time left of the lease at the caller's `now`.
 */
export class TaskClaimedError extends TaskConflictError {
	readonly hint: string;

	constructor(
		readonly taskId: string,
		readonly holder: string,
		readonly leaseUntil: string,
		readonly remainingMs: number,
		readonly ownLease: boolean
	) {
		super(
			`Task "${taskId}" is ${ownLease ? 'already ' : ''}held by "${holder}" under a lease until ${leaseUntil} (${formatDuration(remainingMs)} left); nothing was written`
		);
		this.name = 'TaskClaimedError';
		this.hint = ownLease
			? `Renew it with task set-assignee ${taskId} ${holder} --lease <n>m|h|d.`
			: `Wait for the lease to end (${formatDuration(remainingMs)}), ask "${holder}" to release the task (task unset-assignee ${taskId} --expected "${holder}"), or override with --force (or --expected "${holder}").`;
	}
}

/** A conditional unset (`--expected` or `--force`) of a task assigned to nobody. */
export class TaskNotClaimedError extends TaskConflictError {
	readonly hint = 'Nothing to unset: the task is assigned to nobody (task show <id>).';

	constructor(readonly taskId: string) {
		super(`Task "${taskId}" is not assigned to anyone; nothing was written`);
		this.name = 'TaskNotClaimedError';
	}
}

/** A conditional unset naming somebody who is not the assignee. */
export class TaskReleaseRefusedError extends TaskConflictError {
	readonly hint: string;

	constructor(
		readonly taskId: string,
		readonly holder: string,
		readonly requestedBy: string
	) {
		super(`Task "${taskId}" is assigned to "${holder}", not to "${requestedBy}"; nothing was written`);
		this.name = 'TaskReleaseRefusedError';
		this.hint = `Unset it with --expected "${holder}", or anyway with --force.`;
	}
}

function hasControlCharacter(text: string): boolean {
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code < 0x20 || code === 0x7f) return true;
	}
	return false;
}

function normalizeText(field: 'priority' | 'assignee', value: string, max: number): string {
	const trimmed = value.trim();
	const named = `${field === 'assignee' ? 'an' : 'a'} ${field}`;
	if (trimmed === '') {
		throw new InvalidTaskFieldError(field, `${named} cannot be blank`, `Give the ${field}.`);
	}
	if (trimmed.length > max) {
		throw new InvalidTaskFieldError(
			field,
			`${named} is at most ${max} characters (this one has ${trimmed.length})`,
			`Shorten it to ${max} characters or less.`
		);
	}
	if (hasControlCharacter(trimmed)) {
		throw new InvalidTaskFieldError(
			field,
			`${named} cannot contain control characters (newline, tab...)`,
			`Give the ${field} on one line, plain text.`
		);
	}
	return trimmed;
}

/**
 * Trimmed priority. Throws {@link InvalidTaskFieldError} when blank, over {@link PRIORITY_MAX} or holding a control
 * character, and {@link UnknownPriorityError} when `allowed` is given and does not list it (exact match).
 */
export function normalizePriority(value: string, allowed?: readonly string[]): string {
	const priority = normalizeText('priority', value, PRIORITY_MAX);
	if (allowed !== undefined && !allowed.includes(priority)) {
		throw new UnknownPriorityError(priority, allowed);
	}
	return priority;
}

/** The keys of records written before `assignee` + `claimUntil`. */
interface LegacyClaimKeys {
	claimedBy?: string;
	claimedAt?: string;
	leaseUntil?: string;
}

/**
 * Old data, read lazily and deterministically (every read; the next write stores it): `claimedBy` present means the assignee is that
 * name, else the assignee stays; the old `leaseUntil` is `claimUntil`. The person who was responsible apart from the claim is kept in
 * `formerAssignee`, which only a message of the previous schema reads (see OperationStamp.legacyAssignment). In place.
 */
export function readLegacyClaim<T extends { assignee?: string; claimUntil?: string; formerAssignee?: string }>(
	record: T
): T {
	const old = record as T & LegacyClaimKeys;
	if (old.claimedBy !== undefined) {
		if (old.assignee !== undefined) old.formerAssignee = old.assignee;
		old.assignee = old.claimedBy;
	}
	if (old.leaseUntil !== undefined && old.assignee !== undefined) old.claimUntil = old.leaseUntil;
	delete old.claimedBy;
	delete old.claimedAt;
	delete old.leaseUntil;
	return record;
}

/** True when `claimUntil` is set and not over at `now`; a value that is not a date is never over. */
export function isLiveLease(claimUntil: string | undefined, now: string): boolean {
	if (claimUntil === undefined) return false;
	const end = Date.parse(claimUntil);
	return Number.isNaN(end) || end > Date.parse(now);
}

/**
 * The refusal of an unconditional write (set without lease, unset) over a live lease; `name` is the new assignee (the holder itself
 * is never refused), absent for an unset.
 */
export function assertNoLiveLease(
	taskId: string,
	current: { assignee?: string; claimUntil?: string },
	now: string,
	name?: string
): void {
	const { assignee, claimUntil } = current;
	if (assignee === undefined || assignee === name || !isLiveLease(claimUntil, now)) return;
	const remaining = Math.max(0, Date.parse(claimUntil!) - Date.parse(now)) || 0;
	throw new TaskClaimedError(taskId, assignee, claimUntil!, remaining, false);
}

/** Trimmed assignee (free text, 1 to {@link ASSIGNEE_MAX} characters, no control character). */
export function normalizeAssignee(value: string): string {
	return normalizeText('assignee', value, ASSIGNEE_MAX);
}

/** The shortest lease of a claim: one second. */
export const LEASE_MS_MIN = 1000;
/** The longest lease of a claim: one week. The config limit (MAX_LEASE_MINUTES) is derived from it. */
export const LEASE_MS_MAX = 7 * 24 * 60 * 60_000;

/** Refuses a lease length (ms) outside {@link LEASE_MS_MIN}..{@link LEASE_MS_MAX}. The one rule of every backend. */
export function assertLeaseLength(leaseMs: number): void {
	if (leaseMs < LEASE_MS_MIN || leaseMs > LEASE_MS_MAX) {
		throw new InvalidTaskFieldError(
			'lease',
			`a lease is 1 second to ${LEASE_MS_MAX / 60_000} minutes (7 days), found ${leaseMs} ms`,
			'Give a lease of at least a second and at most 7 days (for example --lease 30m).'
		);
	}
}

/** Epoch ms of an ISO instant; throws {@link InvalidTaskFieldError} naming `what` when it is not one. */
export function parseInstant(value: string, what: string): number {
	const time = Date.parse(value);
	if (Number.isNaN(time)) {
		throw new InvalidTaskFieldError(
			'lease',
			`${what} "${value}" is not an ISO 8601 instant`,
			'Use a date-time such as 2026-11-14T10:30:00.000Z.'
		);
	}
	return time;
}

/** A text of a holder (host, machine id, process start, session) is at most this many characters (after trimming). */
export const HOLDER_TEXT_MAX = 200;
/** The largest pid a holder may name (a 32-bit signed integer). */
export const HOLDER_PID_MAX = 2_147_483_647;

/**
 * Who is behind a claim, so that a later worker can tell whether the holder is still alive. All of it is optional but `host`: a field
 * that is not known is absent, never invented. `pid` is the process that stands for the worker (an agent session, not the short-lived
 * CLI that wrote the claim); `procStart` is the opaque start token of that process (see `processStartToken`).
 */
export interface ClaimHolder {
	/** Host name of the machine the holder runs on. */
	host: string;
	/** One-way hash of the machine id of that machine, when the OS gives one: tells apart two machines with the same host name. */
	machineId?: string;
	pid?: number;
	procStart?: string;
	/** Free text: the session of the agent (for a person who looks at the claim). */
	sessionId?: string;
}

function holderText(key: string, value: unknown): string {
	if (typeof value !== 'string') {
		throw new InvalidTaskFieldError('holder', `the holder ${key} must be a text`, `Give the ${key} as a text.`);
	}
	const text = value.trim();
	if (text === '' || text.length > HOLDER_TEXT_MAX || hasControlCharacter(text)) {
		throw new InvalidTaskFieldError(
			'holder',
			`the holder ${key} must be 1 to ${HOLDER_TEXT_MAX} characters on one line`,
			`Give a ${key} of 1 to ${HOLDER_TEXT_MAX} characters, no newline or tab.`
		);
	}
	return text;
}

/** The holder with trimmed texts and only the known keys; throws {@link InvalidTaskFieldError} (field `holder`) on a bad value. */
export function normalizeHolder(holder: ClaimHolder): ClaimHolder {
	const { pid } = holder;
	if (pid !== undefined && (!Number.isInteger(pid) || pid < 1 || pid > HOLDER_PID_MAX)) {
		throw new InvalidTaskFieldError(
			'holder',
			`the holder pid must be a whole number from 1 to ${HOLDER_PID_MAX}, found ${String(pid)}`,
			'Give the process id of the worker (for example --holder-pid 12345).'
		);
	}
	return {
		host: holderText('host', holder.host),
		...(holder.machineId === undefined ? {} : { machineId: holderText('machineId', holder.machineId) }),
		...(pid === undefined ? {} : { pid }),
		...(holder.procStart === undefined ? {} : { procStart: holderText('procStart', holder.procStart) }),
		...(holder.sessionId === undefined ? {} : { sessionId: holderText('sessionId', holder.sessionId) }),
	};
}

/**
 * A claim holder whose process the SENDER of a distributed claim found gone. An applier judges that process gone and no other: it
 * never looks at the processes of its own machine.
 */
export interface GoneHolder {
	pid: number;
	procStart?: string;
}

/** The probe of an applier: `dead` for the holder process `gone` names, `unknown` (the lease decides) for every other. */
export function carriedHolderProbe(gone: GoneHolder | undefined): HolderProbe {
	return holder =>
		gone !== undefined && holder.pid === gone.pid && holder.procStart === gone.procStart ? 'dead' : 'unknown';
}

/** What a caller asks for when it claims a task. The clock is the caller's: `now` is the instant the rules are judged at. */
export interface ClaimRequest {
	/** The name taking the lease: it becomes the `assignee`. */
	claimedBy: string;
	/** Who is behind the claim (see {@link ClaimHolder}); without it the claim is judged by its lease alone. */
	holder?: ClaimHolder;
	/** Read by an imposed (stamped) write only; see {@link GoneHolder}. */
	goneHolder?: GoneHolder;
	/** ISO instant the lease ends; must be after `now`. */
	leaseUntil: string;
	/** ISO instant of the claim. */
	now: string;
	/** Take the task even when someone else holds a live lease. */
	force?: boolean;
	/** The worker already holds the task: extend the lease instead of refusing. */
	renew?: boolean;
}

export type ClaimOutcome = 'claimed' | 'renewed' | 'takeover';

export interface ClaimDecision {
	outcome: ClaimOutcome;
	/** The holder of the lease a takeover replaced. */
	previousAssignee?: string;
	/** Set when a LIVE lease was taken because the process of its holder is gone (same machine): the text says which. */
	takeoverReason?: string;
}

export interface DecideClaimOptions {
	/** Judges the process of a holder; default: the OS of this machine (`probeHolderProcess`). Tests inject their own. */
	probeHolder?: HolderProbe;
}

// A live lease whose holder is provably gone: both holders on the same machine, the holder's process judged `dead`. Anything the
// probe cannot say (another machine, no pid, an unreadable start) leaves the lease to run out.
function goneHolderReason(
	current: { holder?: ClaimHolder },
	request: ClaimRequest,
	probe: HolderProbe
): string | undefined {
	const theirs = current.holder;
	const mine = request.holder;
	if (theirs === undefined || mine === undefined || theirs.pid === undefined) return undefined;
	if (!sameHolderMachine(mine, theirs)) return undefined;
	if (probe(theirs) !== 'dead') return undefined;
	return `its lease is live but the process of its holder (pid ${theirs.pid} on ${theirs.host}) is gone`;
}

/**
 * The claim rules, judged at `request.now` against what the task holds. Throws {@link TaskClaimedError} when the claim is
 * refused. The request must already be normalized (see `normalizeClaimRequest`). A live lease held by a process of this machine that
 * is gone does not refuse the claim (`takeoverReason`); the lease of another machine is judged by its end only.
 */
export function decideClaim(
	taskId: string,
	current: { assignee?: string; claimUntil?: string; holder?: ClaimHolder },
	request: ClaimRequest,
	options: DecideClaimOptions = {}
): ClaimDecision {
	// An assignee without a lease holds nothing: a leased set simply replaces it.
	const holder = current.claimUntil === undefined ? undefined : current.assignee;
	if (holder === undefined) {
		return { outcome: 'claimed' };
	}
	const probe = options.probeHolder ?? probeHolderProcess;
	const now = Date.parse(request.now);
	const leaseEnd = Date.parse(current.claimUntil!);
	const live = !Number.isNaN(leaseEnd) && leaseEnd > now;
	if (holder === request.claimedBy) {
		if (request.renew === true) {
			return { outcome: 'renewed' };
		}
		if (live) {
			const reason = goneHolderReason(current, request, probe);
			if (reason === undefined)
				throw new TaskClaimedError(taskId, holder, current.claimUntil!, leaseEnd - now, true);
			return { outcome: 'claimed', takeoverReason: reason };
		}
		// Same name, lease over (or none): a fresh claim.
		return { outcome: 'claimed' };
	}
	if (live && request.force !== true) {
		const reason = goneHolderReason(current, request, probe);
		if (reason === undefined)
			throw new TaskClaimedError(taskId, holder, current.claimUntil!, leaseEnd - now, false);
		return { outcome: 'takeover', previousAssignee: holder, takeoverReason: reason };
	}
	return { outcome: 'takeover', previousAssignee: holder };
}

/** The request with a trimmed `claimedBy` and ISO instants rewritten canonically; throws {@link InvalidTaskFieldError} on bad input. */
export function normalizeClaimRequest(request: ClaimRequest): ClaimRequest {
	const claimedBy = normalizeAssignee(request.claimedBy);
	const now = parseInstant(request.now, 'now');
	const leaseUntil = parseInstant(request.leaseUntil, 'leaseUntil');
	if (leaseUntil <= now) {
		throw new InvalidTaskFieldError(
			'lease',
			`leaseUntil ${request.leaseUntil} is not after the claim instant ${request.now}`,
			'Give a lease that ends in the future (for example --lease 30m).'
		);
	}
	assertLeaseLength(leaseUntil - now);
	const { holder, ...others } = request;
	return {
		...others,
		claimedBy,
		...(holder === undefined ? {} : { holder: normalizeHolder(holder) }),
		now: new Date(now).toISOString(),
		leaseUntil: new Date(leaseUntil).toISOString(),
	};
}
