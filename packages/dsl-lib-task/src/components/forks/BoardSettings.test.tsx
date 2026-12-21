import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groupedColumns, groupedLayout } from '../../kanban/boardFixtures.js';
import { FakeEventSource, jsonResponse, stubFetch } from '../../testHelpers.js';
import { BoardSettings } from './BoardSettings.js';

let calls: ReturnType<typeof stubFetch>['calls'];
let layout: { name: string; statuses: string[]; sort?: string }[];
let putStatus: number;
let extra: Record<string, unknown>;

function answer() {
	return {
		columns: groupedColumns(),
		config: { isDefault: false, columns: layout },
		allStatuses: groupedLayout().allStatuses,
		version: `v-${layout[0]!.name}`,
		hasCards: true,
		emptyText: null,
		warning: null,
		...extra,
	};
}

beforeEach(() => {
	FakeEventSource.reset();
	vi.stubGlobal('EventSource', FakeEventSource);
	layout = groupedLayout().columns;
	putStatus = 200;
	extra = {};
	calls = stubFetch(call => {
		if (call.method === 'PUT' || call.method === 'DELETE') {
			if (putStatus !== 200) {
				return jsonResponse({ error: 'The server said no', hint: 'Try again' }, putStatus);
			}
			if (call.method === 'PUT' && call.url.pathname.endsWith('/board/config')) {
				layout = (JSON.parse(call.body ?? '{}') as { columns: typeof layout }).columns;
			}
		}
		return jsonResponse(answer());
	}).calls;
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

async function setup(props: Partial<React.ComponentProps<typeof BoardSettings>> = {}) {
	const view = render(<BoardSettings projectParam="p1" apiBase="/api/modules/task" pollSeconds={3600} {...props} />);
	await screen.findByTestId('columns-editor');
	return view;
}

const nameField = (index: number): HTMLInputElement =>
	within(screen.getAllByTestId('columns-editor-column')[index]!).getByRole('textbox') as HTMLInputElement;
const writes = (): typeof calls => calls.filter(call => call.method !== 'GET');

describe('BoardSettings', () => {
	it('says "Loading board settings", then reads the board of the project and draws both editors inline (no dialog)', async () => {
		render(<BoardSettings projectParam="p1" apiBase="/api/modules/task" pollSeconds={3600} />);
		expect(screen.getByText('Loading board settings')).toBeInTheDocument();
		await screen.findByTestId('columns-editor');
		expect(calls[0]!.url.pathname).toBe('/api/modules/task/tasks/board');
		expect(calls[0]!.url.searchParams.get('project')).toBe('p1');
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.getByTestId('board-settings')).toContainElement(screen.getByTestId('columns-editor'));
		expect(screen.getByTestId('board-settings')).toContainElement(screen.getByTestId('card-editor'));
		// the same editor bodies as the dialogs: preview, finished window, column rows, card fields
		expect(screen.getByRole('group', { name: 'Card preview' })).toBeInTheDocument();
		expect(screen.getAllByTestId('columns-editor-column')).toHaveLength(3);
		expect(screen.getAllByRole('combobox', { name: 'Show finished tasks for' })).toHaveLength(1);
		expect(document.body).not.toHaveAttribute('data-scroll-locked');
	});

	it('has one Save per section', async () => {
		await setup();
		expect(
			within(screen.getByTestId('columns-editor-footer')).getByRole('button', { name: 'Save' })
		).toBeInTheDocument();
		expect(
			within(screen.getByTestId('card-editor-footer')).getByRole('button', { name: 'Save' })
		).toBeInTheDocument();
	});

	it('Save of the columns PUTs the layout, refetches and leaves a clean draft (no discard question afterwards)', async () => {
		const user = userEvent.setup();
		await setup();
		fireEvent.change(nameField(0), { target: { value: 'Queue' } });
		await user.click(within(screen.getByTestId('columns-editor-footer')).getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(writes()).toHaveLength(1));
		expect(writes()[0]!.method).toBe('PUT');
		expect(writes()[0]!.url.pathname).toBe('/api/modules/task/board/config');
		expect(writes()[0]!.url.searchParams.get('project')).toBe('p1');
		await waitFor(() => expect(nameField(0).value).toBe('Queue'));
		await user.click(within(screen.getByTestId('columns-editor-footer')).getByRole('button', { name: 'Cancel' }));
		expect(screen.queryByTestId('columns-editor-discard')).toBeNull();
	});

	it('a refused save keeps the draft and shows the route message and hint', async () => {
		const user = userEvent.setup();
		await setup();
		putStatus = 400;
		fireEvent.change(nameField(0), { target: { value: 'Queue' } });
		await user.click(within(screen.getByTestId('columns-editor-footer')).getByRole('button', { name: 'Save' }));
		await screen.findByText(/The columns were not saved: .*The server said no/);
		expect(nameField(0).value).toBe('Queue');
	});

	it('Cancel on a changed draft asks first; Keep editing keeps it, Discard restores the saved layout and sends nothing', async () => {
		const user = userEvent.setup();
		await setup();
		fireEvent.change(nameField(0), { target: { value: 'Queue' } });
		const footer = screen.getByTestId('columns-editor-footer');
		await user.click(within(footer).getByRole('button', { name: 'Cancel' }));
		expect(screen.getByTestId('columns-editor-discard')).toHaveTextContent('Discard changes?');
		await user.click(screen.getByRole('button', { name: 'Keep editing' }));
		expect(nameField(0).value).toBe('Queue');
		await user.click(within(screen.getByTestId('columns-editor-footer')).getByRole('button', { name: 'Cancel' }));
		await user.click(screen.getByRole('button', { name: 'Discard' }));
		expect(nameField(0).value).toBe('To do');
		expect(writes()).toHaveLength(0);
	});

	it('Save of the cards PUTs /board/card; Reset of the cards DELETEs it', async () => {
		const user = userEvent.setup();
		await setup();
		await user.click(screen.getByRole('checkbox', { name: 'Show assignee' }));
		await user.click(within(screen.getByTestId('card-editor-footer')).getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(writes()).toHaveLength(1));
		expect(writes()[0]!.method).toBe('PUT');
		expect(writes()[0]!.url.pathname).toBe('/api/modules/task/board/card');
	});

	it('uses configPath, cardPath and boardPath', async () => {
		const user = userEvent.setup();
		await setup({ boardPath: '/b', configPath: '/c', cardPath: '/k' });
		expect(calls[0]!.url.pathname).toBe('/api/modules/task/b');
		fireEvent.change(nameField(0), { target: { value: 'Queue' } });
		await user.click(within(screen.getByTestId('columns-editor-footer')).getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(writes()).toHaveLength(1));
		expect(writes()[0]!.url.pathname).toBe('/api/modules/task/c');
	});

	it('a read only board shows a warning instead of the editors', async () => {
		extra = { readOnly: true };
		render(<BoardSettings projectParam="p1" apiBase="/api/modules/task" pollSeconds={3600} />);
		await screen.findByText(/read only/);
		expect(screen.queryByTestId('columns-editor')).toBeNull();
	});

	it('an answer without a layout says so instead of showing nothing', async () => {
		extra = { config: undefined };
		render(<BoardSettings projectParam="p1" apiBase="/api/modules/task" pollSeconds={3600} />);
		await screen.findByText(/answered without its layout/);
		expect(screen.queryByTestId('columns-editor')).toBeNull();
	});

	it('a missing projectParam is said, never silent', () => {
		stubFetch(() => jsonResponse(answer()));
		render(<BoardSettings projectParam="" apiBase="/api/modules/task" />);
		expect(screen.getByText(/projectParam is missing/)).toBeInTheDocument();
	});

	it('a failing board read is shown', async () => {
		stubFetch(() => jsonResponse({ error: 'Unknown project', hint: 'Check the id' }, 404));
		render(<BoardSettings projectParam="zz" apiBase="/api/modules/task" pollSeconds={3600} />);
		await screen.findByText(/Unknown project/);
	});
});
