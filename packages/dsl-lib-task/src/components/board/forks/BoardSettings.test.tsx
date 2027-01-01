import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { LayoutColumn } from '../../../kanban/boardModel.js';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groupedColumns, groupedLayout } from '../../../kanban/boardFixtures.js';
import { fakeBoard } from '../../../testing/testHelpers.js';
import { createBoardHost } from '../../../testing/testBoardHost.js';
import type { BoardAnswer } from '../../../testing/testBoardHost.js';
import { DISCONNECT_GRACE_MS } from '../../../kanban/useLiveBoard.js';
import { BoardSettings } from './BoardSettings.js';

let host: ReturnType<typeof createBoardHost>;
let layout: LayoutColumn[];
let refuse: string | null;

function answer(): BoardAnswer {
	return {
		columns: groupedColumns(),
		config: { isDefault: false, columns: layout },
		allStatuses: groupedLayout().allStatuses,
		version: `v-${layout[0]!.name}`,
	};
}

beforeEach(() => {
	layout = groupedLayout().columns;
	refuse = null;
	// The page: saveBoardLayout stores the columns, the board source then answers them back.
	host = createBoardHost({
		answer,
		respond: call => {
			if (refuse !== null) {
				return { error: refuse, status: 400 };
			}
			if (call.name === 'saveBoardLayout') {
				layout = (call.body as { columns: typeof layout }).columns;
			}
			return {};
		},
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** Renders the component the way the page does (every required prop given), `extra` overriding or removing props. */
function renderSettings(extra: Record<string, unknown> = {}) {
	return render(
		<host.Host first={answer()} extra={extra}>
			{props => <BoardSettings {...(props as unknown as React.ComponentProps<typeof BoardSettings>)} />}
		</host.Host>
	);
}

describe('BoardSettings live stream', () => {
	it('says nothing while the stream is opening, and says the connection was lost afterwards', async () => {
		await setup();
		expect(screen.queryByText(/disconnected/i)).toBeNull();

		act(() => fakeBoard.link('live'));
		vi.useFakeTimers();
		act(() => fakeBoard.link('disconnected'));
		act(() => void vi.advanceTimersByTime(DISCONNECT_GRACE_MS - 1));
		expect(screen.queryByText(/disconnected/i)).toBeNull();

		act(() => void vi.advanceTimersByTime(1));
		expect(screen.getByText(/disconnected/i)).toBeInTheDocument();

		act(() => fakeBoard.link('live'));
		expect(screen.queryByText(/disconnected/i)).toBeNull();
	});
});

async function setup(extra: Record<string, unknown> = {}) {
	const view = renderSettings(extra);
	await screen.findByTestId('columns-editor');
	return view;
}

const nameField = (index: number): HTMLInputElement =>
	within(screen.getAllByTestId('columns-editor-column')[index]!).getByRole('textbox') as HTMLInputElement;
const writes = (): typeof host.calls => host.calls;

describe('BoardSettings', () => {
	it('draws both editors inline from its props (no dialog, no request of its own)', async () => {
		renderSettings();
		await screen.findByTestId('columns-editor');
		expect(screen.queryByText('Loading board settings')).toBeNull();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.getByTestId('board-settings')).toContainElement(screen.getByTestId('columns-editor'));
		expect(screen.getByTestId('board-settings')).toContainElement(screen.getByTestId('card-editor'));
		// the same editor bodies as the dialogs: preview, finished window, column rows, card fields
		expect(screen.getByRole('group', { name: 'Card preview' })).toBeInTheDocument();
		expect(screen.getAllByTestId('columns-editor-column')).toHaveLength(3);
		expect(screen.getAllByRole('combobox', { name: 'Show finished tasks for' })).toHaveLength(1);
		expect(document.body.style.overflow).not.toBe('hidden');
		expect(screen.queryByRole('alert')).toBeNull();
		expect(host.calls).toHaveLength(0);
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

	it('Save of the columns runs saveBoardLayout, reloads the board source and leaves a clean draft (no discard question afterwards)', async () => {
		const user = userEvent.setup();
		await setup();
		fireEvent.change(nameField(0), { target: { value: 'Queue' } });
		await user.click(within(screen.getByTestId('columns-editor-footer')).getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(writes()).toHaveLength(1));
		expect(writes()[0]!.name).toBe('saveBoardLayout');
		expect(writes()[0]!.params).toMatchObject({ projectParam: 'p1' });
		expect((writes()[0]!.body as { columns: Array<{ name: string }> }).columns[0]!.name).toBe('Queue');
		await waitFor(() => expect(host.refreshes).toEqual(['board']));
		// (the editor is remounted at the end of the save; whether it then shows the reloaded layout is not asserted here, see the report)
		await user.click(within(screen.getByTestId('columns-editor-footer')).getByRole('button', { name: 'Cancel' }));
		expect(screen.queryByTestId('columns-editor-discard')).toBeNull();
	});

	it('a refused save keeps the draft and shows the message of the action', async () => {
		const user = userEvent.setup();
		await setup();
		refuse = 'The server said no';
		fireEvent.change(nameField(0), { target: { value: 'Queue' } });
		await user.click(within(screen.getByTestId('columns-editor-footer')).getByRole('button', { name: 'Save' }));
		await screen.findByText(/The columns were not saved: .*The server said no/);
		expect(nameField(0).value).toBe('Queue');
		expect(host.refreshes).toEqual([]);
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

	it('Save of the cards runs saveBoardCards', async () => {
		const user = userEvent.setup();
		await setup();
		await user.click(screen.getByRole('checkbox', { name: 'Show assignee' }));
		await user.click(within(screen.getByTestId('card-editor-footer')).getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(writes()).toHaveLength(1));
		expect(writes()[0]!.name).toBe('saveBoardCards');
		expect(writes()[0]!.params).toMatchObject({ projectParam: 'p1' });
	});

	it('Reset of the cards runs resetBoardCards (offered once a card layout is stored)', async () => {
		const user = userEvent.setup();
		await setup({
			config: { isDefault: false, columns: layout, card: { titleLines: 1, fields: [{ field: 'id' }] } },
		});
		await user.click(
			within(screen.getByTestId('card-editor-footer')).getByRole('button', { name: 'Reset to the usual card' })
		);
		await waitFor(() => expect(writes()).toHaveLength(1));
		expect(writes()[0]!.name).toBe('resetBoardCards');
		expect(writes()[0]!.params).toMatchObject({ projectParam: 'p1' });
	});

	it('a read only board shows a warning instead of the editors', async () => {
		renderSettings({ readOnly: true });
		await screen.findByText(/read only/);
		expect(screen.queryByTestId('columns-editor')).toBeNull();
	});

	it('an answer without a layout says so instead of showing nothing', async () => {
		renderSettings({ config: undefined });
		await screen.findByText(/answered without its layout/);
		expect(screen.queryByTestId('columns-editor')).toBeNull();
	});

	it('a missing projectParam is said, never silent', () => {
		renderSettings({ projectParam: '' });
		expect(screen.getByText(/projectParam is missing/)).toBeInTheDocument();
	});
});

describe('BoardSettings authoring errors (a prop the view must give)', () => {
	beforeEach(() => {
		vi.spyOn(console, 'error').mockImplementation(() => undefined);
		vi.spyOn(console, 'warn').mockImplementation(() => undefined);
	});

	it('no columns: says "Loading board settings" and a danger notice names the prop and the YAML to bind', () => {
		renderSettings({ columns: undefined });
		expect(screen.getByText('Loading board settings')).toBeInTheDocument();
		expect(screen.getByText(/BoardSettings: `columns` is not set/)).toBeInTheDocument();
		expect(screen.getByText(/\$sources\.board\.columns/)).toBeInTheDocument();
		expect(screen.queryByTestId('columns-editor')).toBeNull();
	});

	it('no onRefresh: a danger notice names the prop, the editors still draw, and a save then says the board cannot be read again', async () => {
		const user = userEvent.setup();
		await setup({ onRefresh: undefined });
		expect(screen.getByText(/BoardSettings: `onRefresh` is not set/)).toBeInTheDocument();
		expect(screen.getByText(/\$ctx\.\$refresh/)).toBeInTheDocument();
		fireEvent.change(nameField(0), { target: { value: 'Queue' } });
		await user.click(within(screen.getByTestId('columns-editor-footer')).getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(writes()).toHaveLength(1));
		expect(host.refreshes).toEqual([]);
		expect(screen.getAllByText(/BoardSettings: `onRefresh` is not set/).length).toBeGreaterThan(0);
	});

	it('a save without saveLayoutAction runs nothing and says which prop and which $actions entry to add', async () => {
		const user = userEvent.setup();
		await setup({ saveLayoutAction: undefined });
		fireEvent.change(nameField(0), { target: { value: 'Queue' } });
		await user.click(within(screen.getByTestId('columns-editor-footer')).getByRole('button', { name: 'Save' }));
		await screen.findByText(/The columns were not saved: .*saveLayoutAction. is not set/);
		expect(screen.getByText(/saveBoardLayout/)).toBeInTheDocument();
		expect(host.calls).toHaveLength(0);
		expect(nameField(0).value).toBe('Queue');
	});

	it('a save of the cards without saveCardsAction runs nothing and names the prop', async () => {
		const user = userEvent.setup();
		await setup({ saveCardsAction: undefined });
		await user.click(screen.getByRole('checkbox', { name: 'Show assignee' }));
		await user.click(within(screen.getByTestId('card-editor-footer')).getByRole('button', { name: 'Save' }));
		await screen.findByText(/The cards were not saved: .*saveCardsAction. is not set/);
		expect(host.calls).toHaveLength(0);
	});
});
