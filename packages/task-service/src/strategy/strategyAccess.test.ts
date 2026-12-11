import { describe, expect, it } from 'vitest';

import type { BatchAllowSupport, CheckLine, TransportAllowEntry } from '../plugins/kinds.js';
import { summarizeAccess } from './strategyAccess.js';
import type { ResolvedStrategy } from './strategyResolve.js';

const ENTRY: TransportAllowEntry = {
	peer: 'box',
	shell: 'sh',
	text: 'task serve -p <p:name> --stdio',
	why: 'test',
	stdin: { format: 'json', chars: ['utf8-text'], max: '64k' },
	adminCommand: 'machine admin allow box -- "task serve -p <p:name> --stdio"',
};

interface Fake {
	entries?: () => TransportAllowEntry[];
	batch?: () => Promise<BatchAllowSupport>;
}

// Only the fields summarizeAccess reads are modelled.
const strategyOf = (fake: Fake): ResolvedStrategy =>
	({
		type: 'remote',
		transport: {
			options: {},
			plugin: {
				allowEntries: fake.entries ?? (() => [ENTRY]),
				batchAllowSupport: fake.batch ?? (() => Promise.resolve({ state: 'available' } as const)),
			},
		},
	}) as unknown as ResolvedStrategy;

const ok = (name: string): CheckLine => ({ name, status: 'ok', text: 'fine' });

describe('summarizeAccess', () => {
	it('is `ready` only when no line failed', async () => {
		const summary = await summarizeAccess(strategyOf({}), [ok('backend')], { name: 'p' }, true);
		expect(summary.state).toBe('ready');
		expect(summary.fix).toEqual([]);
	});

	it('is NOT `ready` when the peer answered but another line failed (project missing there, statuses differ...)', async () => {
		const lines: CheckLine[] = [
			ok('backend'),
			{ name: 'statuses', status: 'error', text: 'the peer has other statuses', fix: 'align the statuses' },
		];
		const summary = await summarizeAccess(strategyOf({}), lines, { name: 'p' }, true);
		expect(summary.state).toBe('unknown');
		expect(summary.cause).toContain('statuses: the peer has other statuses');
		expect(summary.fix).toEqual(['align the statuses', 'task strategy check']);
	});

	it('offers the pipe line FIRST for a plain missing entry', async () => {
		const access = { state: 'needs-allow-entry', cause: 'c', actor: 'admin', fix: ['machine admin allow box -- x'] } as const;
		const lines: CheckLine[] = [{ name: 'backend', status: 'error', text: 't', access: { ...access, fix: [...access.fix] } }];
		const summary = await summarizeAccess(strategyOf({}), lines, { name: 'p' }, true);
		expect(summary.fix[0]).toContain('machine batch-allow box --manifest -');
		expect(summary.fix[1]).toBe('machine admin allow box -- x');
	});

	it('offers the pipe line AFTER a step that withdraws a faulty entry', async () => {
		const fix = ['machine admin allow box --remove --index 3', 'machine admin allow box -- x'];
		const lines: CheckLine[] = [
			{ name: 'backend', status: 'error', text: 't', access: { state: 'needs-allow-entry', cause: 'c', actor: 'admin', fix } },
		];
		const summary = await summarizeAccess(strategyOf({}), lines, { name: 'p' }, true);
		expect(summary.fix.slice(0, 2)).toEqual(fix);
		expect(summary.fix[2]).toContain('machine batch-allow box --manifest -');
	});

	it('says why when the entries cannot be computed, never "no machine involved"', async () => {
		const strategy = strategyOf({
			entries: () => {
				throw new Error('no peer configured');
			},
		});
		const summary = await summarizeAccess(strategy, [], { name: 'p' }, true);
		expect(summary.state).toBe('unknown');
		expect(summary.cause).toContain('no peer configured');
	});

	it('reports an unreadable machine help instead of reading it as absent', async () => {
		const strategy = strategyOf({
			batch: () => Promise.reject(new Error('machine --help failed')),
		});
		const summary = await summarizeAccess(strategy, [ok('backend')], { name: 'p' }, true);
		expect(summary.allowSet?.batchAllow).toBe('unreadable');
		expect(summary.allowSet?.batchAllowMessage).toContain('machine --help failed');
	});
});
