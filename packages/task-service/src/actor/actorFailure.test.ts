import { describe, expect, it } from 'vitest';

import { ConfigEditError } from '@wadeck-app/task-core';

import { classifyActorFailure } from './actorFailure.js';

describe('actor failure classification', () => {
	it('a config that cannot be edited section by section is refused: a redelivery would end the same', () => {
		expect(classifyActorFailure(new ConfigEditError('flow style')).result).toBe('refused');
	});
});
