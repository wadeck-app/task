// The actor: the third adapter over task-service (beside the CLI and the app-module). Lines in, one message at a time:
// claim, apply on the project's storage, publish the local events, answer. Nothing but the protocol goes to `write`.
import * as crypto from 'node:crypto';
import * as readline from 'node:readline';

import { ACTOR_FILE_OPERATIONS, OPERATION_CATALOGUE, WriteLockTimeoutError, parseActorCommand } from '@wadeck-app/task-core';
import type { OperationName } from '@wadeck-app/task-core';
import {
	ActorRefusedError,
	CreatedTaskIncompleteError,
	PartialDeleteError,
	appendTaskLog,
	applyActorOperation,
	classifyActorFailure,
	deliverEvents,
	findActorProject,
	getTaskLogDir,
	openWrappedStorage,
	parseActorInput,
	readDeliveredFiles,
	requireImposedStamps,
	tokenVariablesOf,
} from '@wadeck-app/task-service';
import type { EventSink, TaskEvent } from '@wadeck-app/task-service';

import { claimLine, doneLine, parseDelivery, stampTime } from './protocol.js';
import type { AnswerResult, Delivery } from './protocol.js';
import { Redactor } from './redact.js';
import { TransientStore } from './transientStore.js';

export { openWrappedStorage };

const REASON_MAX = 500;
const LOG_MAX = 1000;

export interface ActorDeps {
	input: NodeJS.ReadableStream;
	/** Writes one protocol line; resolves once it left the process. */
	write: (line: string) => Promise<void>;
	/** One diagnostic line (stderr). */
	log: (line: string) => void;
	env: NodeJS.ProcessEnv;
	/** The task config dir: task log and the record of the message being handled. */
	configDir: string;
	createSink: (log: (line: string) => void) => EventSink;
	/** The storage written to. Default: {@link openWrappedStorage}. */
	openStorage?: typeof openWrappedStorage;
}

interface Answer {
	result: AnswerResult;
	reason: string;
}

// The operations whose previous schemas had other rules: the responsible person and the claim of a worker were apart.
const ASSIGNMENT_OPERATIONS: ReadonlySet<string> = new Set(['claim', 'release', 'setAssignee', 'clearAssignee']);

type Level = 'info' | 'warn' | 'error';

const LEVELS: Record<AnswerResult, Level> = {
	applied: 'info',
	refused: 'warn',
	ignored: 'warn',
	unavailable: 'error',
	failed: 'error',
};

export async function runActor(deps: ActorDeps): Promise<void> {
	const redactor = new Redactor(deps.env);
	const transient = new TransientStore(deps.configDir);

	const log = (level: Level, text: string): void => {
		const line = redactor.clean(text, LOG_MAX);
		deps.log(`${level} ${line}`);
		const problem = appendTaskLog(getTaskLogDir(deps.configDir), level, `actor: ${line}`);
		if (problem !== undefined) deps.log(`warn the task log cannot be written: ${redactor.clean(problem, LOG_MAX)}`);
	};
	const sink = deps.createSink(line => log('warn', line));

	/** The local events, before the answer. None for a message applied during a catch-up. */
	const publish = async (delivery: Delivery, events: readonly TaskEvent[]): Promise<void> => {
		// What changed on this machine, for the person who follows `task cli logs`: names and states, never a text.
		for (const event of events) {
			const { taskKey, taskId, taskProjectName, status } = event.payload as {
				taskKey?: string;
				taskId?: string;
				taskProjectName?: string;
				status?: string;
			};
			const state = status === undefined ? '' : ` status=${status}`;
			log('info', `id=${delivery.id} change ${event.name} project=${taskProjectName ?? '-'} task=${taskKey ?? taskId ?? '-'}${state}`);
		}
		if (delivery.catchup) {
			for (const event of events) {
				log('info', `id=${delivery.id} event ${event.name} task=${event.payload.taskId ?? '-'} suppressed (catch-up)`);
			}
			return;
		}
		const { undelivered } = await deliverEvents(sink, events);
		for (const { event, reason } of undelivered) {
			log('error', `id=${delivery.id} event ${event.name} not delivered: ${reason}`);
		}
	};

	const handle = async (delivery: Delivery): Promise<Answer> => {
		const { id } = delivery;
		transient.keepOnly(id);
		const command = parseActorCommand(delivery.command);
		if (command === undefined) throw new ActorRefusedError('the command must be: task <operation> -p <project name>');

		const digest = crypto.createHash('sha256')
			.update(
				JSON.stringify([
					delivery.command,
					delivery.stdin,
					// The path is this machine's own: not part of the content.
					...(delivery.attachments ?? []).map(({ name, size, sha256 }) => [name, size, sha256]),
				])
			)
			.digest('hex');
		const saved = transient.load(id);
		if (saved !== undefined && saved.digest !== digest) {
			return { result: 'failed', reason: 'another content was already delivered under this message id: not applied' };
		}
		if (saved?.phase === 'applied') {
			await publish(delivery, saved.events);
			return { result: 'applied', reason: saved.note };
		}

		const lookup = findActorProject(command.project, deps.env);
		if (lookup.kind === 'unavailable') return { result: 'unavailable', reason: lookup.reason };
		if (lookup.kind === 'missing') {
			return {
				result: 'ignored',
				reason: `no project named "${command.project}" in the registry at ${lookup.registryDir}: NOT applied on this node (register it to receive the next messages)`,
			};
		}
		const known = Object.hasOwn(OPERATION_CATALOGUE, command.operation)
			? OPERATION_CATALOGUE[command.operation as OperationName].schema
			: undefined;
		if (known !== undefined && command.schema > known) {
			return {
				result: 'unavailable',
				reason: `${command.operation} schema ${command.schema} is newer than this node knows (${known}): update task on this node`,
			};
		}
		const delivered = delivery.attachments ?? [];
		// An older machine would hand the message over without its files: never applied as if it had none.
		if (command.schema >= 2 && ACTOR_FILE_OPERATIONS.has(command.operation) && delivered.length === 0) {
			return {
				result: 'unavailable',
				reason: 'the message announces files and none was delivered: machine cli update on this node, then machine distribute retry task',
			};
		}
		const message = parseActorInput(command.operation, delivery.stdin, readDeliveredFiles(delivered));
		const ctx = (deps.openStorage ?? openWrappedStorage)(lookup.project, deps.env);
		try {
			for (const name of tokenVariablesOf(ctx)) redactor.add(name);
			requireImposedStamps(ctx);
			const {
				events,
				note = '',
				warning,
			} = await applyActorOperation(ctx, message, {
				...(command.configHash === undefined ? {} : { senderConfigHash: command.configHash }),
				stamp: {
					id,
					at: stampTime(delivery),
					author: delivery.author,
					...(ASSIGNMENT_OPERATIONS.has(command.operation) && command.schema < known!
						? { legacyAssignment: true }
						: {}),
				},
				...(saved === undefined ? {} : { saved: saved.reads }),
				beforeFirstWrite: reads => transient.save(id, { digest, phase: 'applying', reads }),
			});
			if (warning !== undefined) log('warn', `id=${id} ${warning}`);
			transient.save(id, { digest, phase: 'applied', events, note });
			await publish(delivery, events);
			return { result: 'applied', reason: note };
		} catch (error) {
			// Part of the operation is stored: its events are told (a retry may tell them again).
			if (error instanceof CreatedTaskIncompleteError || error instanceof PartialDeleteError) {
				await publish(delivery, error.events);
			}
			// Nothing was written: a later attempt must see the state of then.
			if (error instanceof WriteLockTimeoutError) transient.remove(id);
			throw error;
		} finally {
			await ctx.dispose?.();
		}
	};

	const answerTo = async (delivery: Delivery): Promise<Answer> => {
		try {
			return await handle(delivery);
		} catch (error) {
			return classifyActorFailure(error);
		}
	};

	for await (const line of readline.createInterface({ input: deps.input, crlfDelay: Infinity })) {
		if (line.trim() === '') continue;
		const started = performance.now();
		const parsed = parseDelivery(line);
		if (!parsed.ok) {
			// The content is not logged: it may hold a payload.
			log('error', `unreadable message${parsed.id === undefined ? '' : ` id=${parsed.id}`}: ${parsed.reason}`);
			if (parsed.id === undefined) continue;
			await deps.write(claimLine(parsed.id));
			await deps.write(doneLine(parsed.id, 'unavailable', redactor.clean(parsed.reason, REASON_MAX)));
			continue;
		}
		const { delivery } = parsed;
		const operation = parseActorCommand(delivery.command)?.operation ?? '-';
		const facts = `id=${delivery.id} operation=${operation} attempt=${delivery.attempt} node=${delivery.author}`;
		log('info', `${facts} redelivery=${delivery.redelivery} catchup=${delivery.catchup} claimed`);
		await deps.write(claimLine(delivery.id));
		const { result, reason } = await answerTo(delivery);
		const clean = redactor.clean(reason, REASON_MAX);
		log(LEVELS[result], `${facts} ms=${Math.round(performance.now() - started)} result=${result} reason=${clean}`);
		await deps.write(doneLine(delivery.id, result, clean));
	}
	await sink.flush?.();
}
