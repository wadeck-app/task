import { InvalidTaskTextError } from '../errors.js';
import { createTestContext, type TestContext } from '../testing/testHelpers.js';
import { createTask } from './write/createTask.js';
import { addLabel, setMeta, setType } from './write/taskFields.js';
import { addType, listTypes } from './settings/taskTypes.js';

describe('a free text made only of spaces', () => {
	let t: TestContext;
	let id: string;
	beforeEach(async () => {
		t = createTestContext();
		id = (await createTask(t.ctx, { title: 'x' })).task.id;
	});
	afterEach(() => t.cleanup());

	it.each(['', '   ', '\t'])('is refused as a new type (%j), and nothing is saved', name => {
		expect(() => addType(t.ctx, { name })).toThrow(InvalidTaskTextError);
		expect(() => addType(t.ctx, { name })).toThrow('a type cannot be blank');
		expect(listTypes(t.ctx)).toEqual([]);
	});

	it.each([
		['type', () => setType(t.ctx, { id, type: '  ' })],
		['label', () => addLabel(t.ctx, { id, label: '  ' })],
		['metadata key', () => setMeta(t.ctx, { id, key: '  ', value: 'v' })],
	])('is refused as a %s of a task, naming the fix', async (what, run) => {
		await expect(run()).rejects.toMatchObject({
			name: 'InvalidTaskTextError',
			message: `a ${what} cannot be blank`,
			hint: `Give a ${what} with at least one character that is not a space.`,
		});
		const task = await t.ctx.store.get(id);
		expect([task.type, task.labels ?? [], task.meta]).toEqual([undefined, [], undefined]);
	});
});
