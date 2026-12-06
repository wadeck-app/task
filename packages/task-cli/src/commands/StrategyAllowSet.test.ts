// The "Allow set" block of `task strategy check` and the text of `task strategy allow-entries`, as an agent reads them: pure formatting
// over the service result, one test per state wording.
import { describe, expect, it } from 'vitest';

import type { AccessState, StrategyCheck, StrategyTarget } from '@wadeck-app/task-service';

import { formatAllowSet, formatCheck } from './StrategyCommand.js';

const ENTRY =
	'machine admin allow thinkcentre --shell sh --stdin json --stdin-chars utf8-text --stdin-max 64k -- "task serve -p <p:name> --stdio"';

function check(over: Partial<StrategyCheck> & { state: AccessState }): StrategyCheck {
	return {
		ok: over.state === 'ready',
		errors: 0,
		warnings: 0,
		lines: [{ name: 'config', status: 'ok', text: 'ok' }],
		cause: 'because',
		actor: 'someone',
		fix: [],
		allowSet: {
			peers: ['thinkcentre'],
			entries: [{ peer: 'thinkcentre', shell: 'sh', text: 'task serve -p <p:name> --stdio', adminCommand: ENTRY }],
			batchAllow: 'absent',
			pipeCommands: [],
		},
		...over,
	};
}

const text = (result: StrategyCheck): string => formatAllowSet(result).join('\n');

describe('the Allow set block of task strategy check', () => {
	it.each<[AccessState, string, string]>([
		['ready', 'thinkcentre answered', 'nobody'],
		['needs-allow-entry', 'allows no entry', 'the admin of thinkcentre, on the machine that holds its admin key'],
		['waiting-owner-approval', 'held a request', 'the owner of thinkcentre, on thinkcentre'],
		['peer-unreachable', 'could not connect', 'the owner of thinkcentre'],
		['unsupported-machine-version', 'older than', 'the user of this computer'],
		['refused-by-owner', 'blocked', 'the owner of thinkcentre'],
		['unknown', 'cannot classify', 'the user of this computer'],
	])('%s: one word for the state, the cause, who acts and where, the commands', (state, cause, actor) => {
		const block = text(check({ state, cause, actor, fix: state === 'ready' ? [] : ['one command', 'task strategy check'] }));

		expect(block).toContain('Allow set (peer: thinkcentre)');
		expect(block).toContain(`  state:   ${state}\n`);
		expect(block).toContain(cause);
		expect(block).toContain(actor);
		expect(block).toContain(state === 'ready' ? 'nothing to do' : '1. one command');
		if (state !== 'ready') expect(block).toContain('2. task strategy check');
	});

	it('lists the entry to sign, once per peer, whatever the state', () => {
		const block = text(check({ state: 'ready' }));

		expect(block).toContain('what the peer must allow, once per peer (it covers every project of that peer):');
		expect(block).toContain(ENTRY);
	});

	it('says where the batch command stands: installed, not installed (spec only), unreadable with its fix', () => {
		const base = check({ state: 'needs-allow-entry' }).allowSet!;
		const of = (overrides: Partial<NonNullable<StrategyCheck['allowSet']>>) =>
			text(check({ state: 'needs-allow-entry', allowSet: { ...base, ...overrides } }));

		expect(of({ batchAllow: 'available' })).toContain('machine batch-allow is installed here');
		expect(of({ batchAllow: 'absent' })).toContain('machine batch-allow is not installed here (specified, not shipped)');
		const unreadable = of({ batchAllow: 'unreadable', batchAllowMessage: 'the help printed nothing', batchAllowFix: 'reinstall machine' });
		expect(unreadable).toContain('could not tell whether machine batch-allow exists: the help printed nothing');
		expect(unreadable).toContain('fix: reinstall machine');
	});

	it('says "peers" for several peers', () => {
		const base = check({ state: 'ready' }).allowSet!;

		expect(text(check({ state: 'ready', allowSet: { ...base, peers: ['a', 'b'] } }))).toContain('Allow set (peers: a, b)');
	});

	it('prints nothing for a project without a machine transport', () => {
		const { allowSet: _omitted, ...rest } = check({ state: 'not-a-machine-project' });

		expect(formatAllowSet(rest as StrategyCheck)).toEqual([]);
	});

	it('is the LAST block of the printed check', () => {
		const target = { project: { name: 'client' } } as StrategyTarget;
		const printed = formatCheck(target, check({ state: 'needs-allow-entry', fix: ['task strategy check'] }));

		expect(printed.indexOf('Result:')).toBeLessThan(printed.indexOf('Allow set (peer'));
		expect(printed.trimEnd().split('\n').at(-1)).toContain('machine batch-allow');
	});
});
