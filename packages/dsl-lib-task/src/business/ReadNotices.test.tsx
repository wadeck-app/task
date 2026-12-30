import { render, screen } from '@testing-library/react';
import { ReadNotices } from './ReadNotices.js';

describe('ReadNotices', () => {
	it('shows each notice once, whatever number of answers carry it', () => {
		render(<ReadNotices answers={[{ readNotices: ['stale data'] }, undefined, { readNotices: ['stale data', 'old key'] }]} />);

		expect(screen.getAllByRole('status').map(node => node.textContent)).toEqual(['stale data', 'old key']);
	});

	it('draws nothing at all without a notice', () => {
		const { container } = render(<ReadNotices answers={[undefined, {}, { readNotices: [] }]} />);

		expect(container.innerHTML).toBe('');
	});
});
