import { render } from '@testing-library/react';
import { ReloadOnFailure } from './ReloadOnFailure.js';

describe('ReloadOnFailure', () => {
	it('runs the action once per failure, never without one, and draws nothing', () => {
		const onAction = vi.fn();
		const view = (failure?: string) => (
			<ReloadOnFailure failure={failure} action="reloadTask" onAction={onAction} />
		);
		const { container, rerender } = render(view());
		expect(onAction).not.toHaveBeenCalled();

		rerender(view('claimed by "ann"'));
		rerender(view('claimed by "ann"'));
		expect(onAction.mock.calls).toEqual([['reloadTask', {}]]);

		// The next try clears the failure first, so the same words count again.
		rerender(view());
		rerender(view('claimed by "ann"'));
		expect(onAction).toHaveBeenCalledTimes(2);
		expect(container.textContent).toBe('');
	});
});
