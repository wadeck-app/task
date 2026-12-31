import { describe, expect, it } from 'vitest';

import { replaceConfigSections } from './configSections.js';

const TEXT = `# my project
storage:
    type: allowlist-distribute   # keep me
    options:
        storage: { type: local }

statuses:
- todo
# about done
- name: done
  terminal: true

# board of the team
board:
  columns:
    - name: All
      statuses: [todo, done]
types: [bug]
`;

describe('replaceConfigSections', () => {
	it('replaces the listed sections and keeps every other byte', () => {
		const out = replaceConfigSections(TEXT, { statuses: ['open', 'closed'] });
		expect(out).toBe(
			TEXT.replace(
				/statuses:\n- todo\n# about done\n- name: done\n {2}terminal: true\n/,
				'statuses:\n  - open\n  - closed\n'
			)
		);
	});

	it('removes a section and appends a new one', () => {
		const out = replaceConfigSections(TEXT, { types: undefined, priorities: ['p1'] });
		expect(out).toBe(TEXT.replace('types: [bug]\n', 'priorities:\n  - p1\n'));
	});

	it('writes into an empty file', () => {
		expect(replaceConfigSections('', { types: ['bug'] })).toBe('types:\n  - bug\n');
	});

	it('refuses a file it cannot edit safely, naming why', () => {
		expect(() => replaceConfigSections('{ types: [bug], storage: { type: local } }\n', { types: ['x'] })).toThrow(
			/cannot be edited/
		);
	});
});
