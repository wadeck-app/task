import { describe, expect, it } from 'vitest';

import { DistributionUnavailableError } from './distributionErrors.js';

describe('DistributionUnavailableError', () => {
	it.each(['send refused', 'send refused.', 'send refused. Nothing was submitted.'])(
		'says once that nothing was submitted for "%s"',
		reason => {
			expect(new DistributionUnavailableError(reason, 'hint').message).toBe(
				'send refused. Nothing was submitted.'
			);
		}
	);
});
