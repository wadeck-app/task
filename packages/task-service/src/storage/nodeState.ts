// What this node knows about itself for a distributed project, in one file of its data folder: a sender configured differently,
// and refusals of messages already accepted. Never synced, never a trace of the operations.
import * as fs from 'node:fs';
import * as path from 'node:path';

import { writeFileAtomic } from '@wadeck-app/project-sdk';

import type { TaskServiceContext } from '../context/context.js';
import type { CheckLine } from '../plugins/kinds.js';

export const NODE_STATE_FILE = 'distribution-state.json';
const DIVERGENCES_KEPT = 20;

export interface Divergence {
	operationId: string;
	operation: string;
	at: string;
	reason: string;
}

interface NodeState {
	mismatch?: { senderHash: string; operationId: string; at: string };
	divergences: Divergence[];
}

const stateFile = (dataDir: string): string => path.join(dataDir, NODE_STATE_FILE);

function read(dataDir: string): NodeState {
	let text: string;
	try {
		text = fs.readFileSync(stateFile(dataDir), 'utf8');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { divergences: [] };
		throw error;
	}
	const value = JSON.parse(text) as NodeState;
	return { ...value, divergences: value.divergences ?? [] };
}

/** A damaged file is replaced by what is being recorded now: it holds warnings only. */
function update(dataDir: string, change: (state: NodeState) => void): void {
	let state: NodeState;
	try {
		state = read(dataDir);
	} catch {
		state = { divergences: [] };
	}
	change(state);
	fs.mkdirSync(dataDir, { recursive: true });
	writeFileAtomic(stateFile(dataDir), `${JSON.stringify(state)}\n`);
}

/**
 * Records that a message came from a sender whose shareable config differs from this node's, or forgets it once one agrees. Answers
 * the warning to log.
 */
export function noteSenderConfig(
	dataDir: string,
	input: { senderHash: string; localHash: string; operationId: string; at: string }
): string | undefined {
	const { senderHash, localHash, operationId, at } = input;
	if (senderHash === localHash) {
		if (fs.existsSync(stateFile(dataDir))) update(dataDir, state => delete state.mismatch);
		return undefined;
	}
	update(dataDir, state => (state.mismatch = { senderHash, operationId, at }));
	return `the sender of ${operationId} has another shareable config (${senderHash}) than this node (${localHash}): applied all the same`;
}

export function recordDivergence(dataDir: string, divergence: Divergence): void {
	update(dataDir, state => {
		const others = state.divergences.filter(d => d.operationId !== divergence.operationId);
		state.divergences = [...others, { ...divergence, reason: divergence.reason.slice(0, 300) }].slice(
			-DIVERGENCES_KEPT
		);
	});
}

/** The warnings of a project: shown by its commands and by `task storage check`. */
export function storageWarnings(ctx: Pick<TaskServiceContext, 'storage' | 'shareableConfig'>): CheckLine[] {
	let state: NodeState;
	try {
		state = read(ctx.storage.dataDir);
	} catch (error) {
		return [
			{
				name: 'distribution-state',
				status: 'warn',
				text: `${stateFile(ctx.storage.dataDir)} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
				fix: 'Move the file away (it holds warnings only).',
			},
		];
	}
	const lines: CheckLine[] = [];
	const { mismatch, divergences } = state;
	if (mismatch !== undefined && mismatch.senderHash !== ctx.shareableConfig?.hash) {
		lines.push({
			name: 'config-mismatch',
			status: 'warn',
			text: `statuses, types, priorities, fields, defaults or board differ from the machine that sent ${mismatch.operationId} (${mismatch.at})`,
			fix: 'On the machine whose config is right, run: task config sync',
		});
	}
	if (divergences.length > 0) {
		const listed = divergences.map(d => `${d.operation} ${d.operationId}: ${d.reason}`).join(' | ');
		lines.push({
			name: 'divergence',
			status: 'warn',
			text: `${divergences.length} message(s) were refused on this machine; if other machines accepted it, they now differ: ${listed}`,
			fix: `Run task show <id> for the tasks named here and on another machine. If they differ: stop task writes, copy tasks/, task-index.json, attachments/ and idempotency.json of the task data folder from the right machine to this one. Then delete ${stateFile(ctx.storage.dataDir)} (warnings only). No command clears it.`,
		});
	}
	return lines;
}
