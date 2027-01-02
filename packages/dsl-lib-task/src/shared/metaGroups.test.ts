import { describe, expect, it } from 'vitest';
import { groupMeta, keyPrefix, metaLabel, prefixTitle } from './metaGroups.js';

const entry = (key: string) => ({ key, value: 'v' });

describe('metadata key groups', () => {
	it('takes the leading lowercase word of a camelCase key as its prefix', () => {
		expect(keyPrefix('factoryRunMachine')).toBe('factory');
		expect(keyPrefix('factory')).toBeNull();
		expect(keyPrefix('requester')).toBeNull();
		expect(keyPrefix('Factory Run')).toBeNull();
		expect(keyPrefix('ci/runId')).toBeNull();
	});

	it('groups only a prefix shared by 2 keys or more, and keeps the order', () => {
		const result = groupMeta(
			['requester', 'factoryRun', 'notBefore', 'ciRun', 'factoryRunMachine', 'ciUrl'].map(entry)
		);

		expect(result.loose.map(e => e.key)).toEqual(['requester', 'notBefore']);
		expect(result.groups.map(g => [g.prefix, g.entries.map(e => e.key)])).toEqual([
			['factory', ['factoryRun', 'factoryRunMachine']],
			['ci', ['ciRun', 'ciUrl']],
		]);
	});

	it('reads the rest of a key as words', () => {
		expect(metaLabel('factoryIntegrationCommit', 'factory')).toBe('Integration commit');
		expect(metaLabel('factoryRun', 'factory')).toBe('Run');
		expect(metaLabel('factoryPRUrl', 'factory')).toBe('PR url');
		expect(metaLabel('requester', null)).toBe('Requester');
		expect(metaLabel('notBefore', null)).toBe('Not before');
		expect(prefixTitle('factory')).toBe('Factory');
	});

	it('keeps a key that is not camelCase as it is, so a label is never empty', () => {
		expect(metaLabel('ci/run_id', null)).toBe('ci/run_id');
		expect(metaLabel('URL', null)).toBe('URL');
		expect(metaLabel('', null)).toBe('');
	});
});
