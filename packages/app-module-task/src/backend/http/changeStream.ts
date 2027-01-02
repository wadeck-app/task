// The Server-Sent Events streams behind the live pages (GET /board/events, GET /events). The shell has no push bus, so the module
// opens its own streams (the convention of the app-core example module); the browser's EventSource reconnects by itself.
//
// What a stream sends, as unnamed messages (the view's `$type: sse` source reads no named event): `{version}` at once and then only
// when the version changes, `{error, hint}` when the version cannot be read or is only known from the cache of an unreachable
// storage (once per distinct problem; the next good read sends the version again), and a comment line every 20 seconds so a proxy
// does not close an idle stream.
//
// How it notices a change: a write made through THIS module triggers a check at once (ChangeHub.notify, called by the route kit when
// a write delivered its events). A write made by another process (the CLI) is found by the timer: for a local project a stat of
// the task index every tick (2 s: the index is rewritten by every change; the content is read only when it changed), for a github or
// gitlab project a read of the (cached) list every 30 s. A local project is also re-read every 30 s whatever the stat
// says, because a config edit changes the page without touching the index.
//
// Timers are the module's (`ctx.setInterval`): app-core clears them when the module goes, nothing here keeps the process alive.
// One interval of 2 s per open stream, cleared when the client leaves or the module is torn down (closeAll).
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { ModuleContext } from '@wadeck-app/app-core-sdk';
import type { BackendKind } from '@wadeck-app/task-core';
import { storedKindOf } from '@wadeck-app/task-service';
import type { ReadNotice } from '@wadeck-app/task-service';

import { RequestError, toHttpError } from './errors.js';
import { allProjectsFlag } from './request.js';
import { runInRequestScope } from './requestScope.js';
import type { OpenedProject } from '../projects/projects.js';
import type { RouteKit } from '../routes/routeKit.js';

/** The module clock of a stream. */
export const STREAM_TICK_MS = 2000;
/** A comment line every 20 s. */
export const STREAM_HEARTBEAT_TICKS = 10;
/** A read of the list every 30 s (forge storages, and the safety read of a local project). */
export const STREAM_CHECK_TICKS = 15;

/** The browser waits this long before it reconnects after a break. */
const RETRY_MS = 5000;

const STALE_HINT = 'Check the connection and the token of the storage: task storage check -p <project>.';

/** How often the version is read, in ticks: every tick for the local storage (a stat), 30 s for the others (a request). */
export function checkEveryTicks(kind: BackendKind): number {
	return kind === 'local' ? 1 : STREAM_CHECK_TICKS;
}

interface LiveStream {
	/** Reads the version now and sends it when it changed. */
	checkNow(): void;
	close(): void;
}

/** The streams open in this module: a write notifies them, the teardown closes them. */
export interface ChangeHub {
	notify(): void;
	closeAll(): void;
	/** Remembers a stream; the returned function forgets it. */
	add(stream: LiveStream): () => void;
}

export function createChangeHub(): ChangeHub {
	const streams = new Set<LiveStream>();
	return {
		notify() {
			for (const stream of [...streams]) stream.checkNow();
		},
		closeAll() {
			for (const stream of [...streams]) stream.close();
		},
		add(stream) {
			streams.add(stream);
			return () => void streams.delete(stream);
		},
	};
}

/** "mtime:size" of the task index of a local project; "none" while the project has no task yet (the index is created by the first write). */
function indexSignature(indexFile: string): string {
	try {
		const stat = fs.statSync(indexFile);
		return `${stat.mtimeMs}:${stat.size}`;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'none';
		throw error;
	}
}

function versionBlock(version: string): string {
	return `data: ${JSON.stringify({ version })}\n\n`;
}

function problemBlock(error: unknown): string {
	return `data: ${JSON.stringify(toHttpError(error).body)}\n\n`;
}

/** A list served from the cache is not the current one: the reason, as the failure of the read. */
function refuseStale(notices: readonly ReadNotice[]): void {
	const stale = notices.find(notice => notice.kind === 'stale');
	if (stale) throw new RequestError(503, stale.text, STALE_HINT);
}

export interface ChangeStreamOptions {
	route: string;
	/** What the stream is about, for the refusal of `allProjects` ("the board"). */
	subject: string;
	/** A short text that changes if and only if what the page shows changes. Reads the project. */
	version(opened: OpenedProject): Promise<string>;
}

export function registerChangeStream(
	kit: RouteKit,
	ctx: ModuleContext,
	hub: ChangeHub,
	report: (text: string) => void,
	options: ChangeStreamOptions
): void {
	// The project, once per request: a stream keeps the registry id and reopens it for every check (a config edit must be seen).
	const readVersion = async (ref: string): Promise<string> => {
		const { value, notices } = await runInRequestScope(
			async () => options.version(kit.open({ query: { project: ref } })),
			report
		);
		refuseStale(notices);
		return value;
	};

	kit.stream(
		options.route,
		async req => {
			if (allProjectsFlag(req.query, options.subject)) {
				throw new RequestError(
					400,
					`${options.subject} is per project: allProjects is not supported`,
					'Use ?project=<id|name|alias>.'
				);
			}
			const opened = kit.open(req);
			const version = await options.version(opened);
			return {
				ref: opened.project.id,
				// A distributed project keeps local files (the actor writes them): the wrapped kind decides how it is watched.
				kind: storedKindOf(opened.store) as BackendKind,
				indexFile: path.join(opened.storage.dataDir, 'task-index.json'),
				version,
				notices: opened.takeNotices?.() ?? [],
			};
		},
		(prepared, io) => {
			const everyTicks = checkEveryTicks(prepared.kind);
			let lastVersion: string | null = prepared.version;
			let lastProblem: string | null = null;
			let signature: string | null = null;
			try {
				signature = prepared.kind === 'local' ? indexSignature(prepared.indexFile) : null;
			} catch (error) {
				report(
					`${options.route}: cannot stat ${prepared.indexFile}: ${error instanceof Error ? error.message : String(error)}\n`
				);
			}
			let ticks = 0;
			let busy = false;
			let again = false;

			io.write(`retry: ${RETRY_MS}\n\n`);
			const sendProblem = (error: unknown): void => {
				const block = problemBlock(error);
				// `lastVersion` forgotten: the version is sent again once the problem is fixed, even if it is the same.
				lastVersion = null;
				if (block !== lastProblem) {
					lastProblem = block;
					io.write(block);
				}
			};
			try {
				refuseStale(prepared.notices);
				io.write(versionBlock(prepared.version));
			} catch (error) {
				sendProblem(error);
			}

			const check = async (forced: boolean): Promise<void> => {
				if (!io.isOpen()) return;
				if (busy) {
					// A change arrived while a read runs: that read may predate it, so read once more afterwards.
					again = again || forced;
					return;
				}
				busy = true;
				try {
					let run = true;
					let force = forced;
					while (run && io.isOpen()) {
						run = false;
						if (!force && prepared.kind === 'local') {
							// Taken BEFORE the read: a write during the read changes it again and is found by the next tick.
							const now = indexSignature(prepared.indexFile);
							if (now === signature) return;
							signature = now;
						}
						try {
							const version = await readVersion(prepared.ref);
							lastProblem = null;
							if (version !== lastVersion) {
								lastVersion = version;
								io.write(versionBlock(version));
							}
						} catch (error) {
							sendProblem(error);
						}
						if (again) {
							again = false;
							run = true;
							force = true;
						}
					}
				} finally {
					busy = false;
				}
			};
			const checkSafely = (forced: boolean): void => {
				check(forced).catch((error: unknown) => {
					// Only a failure of the stat itself reaches here (the read has its own handler): said, and the stream goes on.
					report(`${options.route}: ${error instanceof Error ? error.message : String(error)}\n`);
				});
			};

			const forget = hub.add({ checkNow: () => checkSafely(true), close: io.end });
			const timer = ctx.setInterval(() => {
				ticks++;
				if (ticks % STREAM_HEARTBEAT_TICKS === 0) io.write(': keepalive\n\n');
				if (ticks % everyTicks === 0) {
					// The forge reads are always real reads; a local one is a stat, plus a real read every 30 s.
					checkSafely(prepared.kind !== 'local' || ticks % STREAM_CHECK_TICKS === 0);
				}
			}, STREAM_TICK_MS);
			io.onClose(() => {
				ctx.clearInterval(timer);
				forget();
			});
		}
	);
}
