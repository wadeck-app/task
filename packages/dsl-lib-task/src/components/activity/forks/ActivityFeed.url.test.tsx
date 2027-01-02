import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React, { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { UrlParamContext } from '@wadeck-app/dsl-ui';
import { ActivityFeed } from './ActivityFeed.js';

const rows = [
	{ at: '2026-11-08T11:00:00.000Z', kind: 'status', text: 'row status' },
	{ at: '2026-11-08T10:00:00.000Z', kind: 'comment', text: 'row comment' },
];

/** A router of one page: the query string of `initial`, shown by `url` after each change. */
function Routed({ initial }: { initial: string }): React.ReactElement {
	const [query, setQuery] = useState(initial);
	const params = new URLSearchParams(query);
	return (
		<UrlParamContext.Provider
			value={{
				get: key => params.get(key),
				set: (key, value) => {
					const next = new URLSearchParams(query);
					if (value === null) next.delete(key);
					else next.set(key, value);
					setQuery(next.toString());
				},
			}}
		>
			<output data-testid="url">{query}</output>
			<ActivityFeed rows={rows} filters={['all', 'history']} />
		</UrlParamContext.Provider>
	);
}

const selected = (): string | null => screen.getByRole('tab', { selected: true }).textContent;

describe('ActivityFeed tab in the URL', () => {
	it('writes the chosen tab to ?activity and removes it for the first tab', async () => {
		const user = userEvent.setup();
		render(<Routed initial="" />);

		await user.click(screen.getByRole('tab', { name: /History/ }));
		expect(screen.getByTestId('url')).toHaveTextContent('activity=history');

		await user.click(screen.getByRole('tab', { name: /All/ }));
		expect(screen.getByTestId('url')).toHaveTextContent('');
	});

	it('opens on the tab of the URL (reload, shared link)', () => {
		render(<Routed initial="activity=history" />);

		expect(selected()).toMatch(/History/);
	});

	it('shows the first tab for an unknown value', () => {
		render(<Routed initial="activity=nope" />);

		expect(selected()).toMatch(/All/);
	});
});
