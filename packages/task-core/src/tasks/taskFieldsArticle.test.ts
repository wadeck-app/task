import { normalizeAssignee, normalizePriority } from './taskFields.js';

describe('the article of a refused field', () => {
	it('is "an" before assignee and "a" before priority', () => {
		expect(() => normalizeAssignee(' ')).toThrow(/^an assignee cannot be blank$/);
		expect(() => normalizeAssignee('a\nb')).toThrow(/^an assignee cannot contain/);
		expect(() => normalizeAssignee('a'.repeat(101))).toThrow(/^an assignee is at most/);
		expect(() => normalizePriority(' ')).toThrow(/^a priority cannot be blank$/);
	});
});
