import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '../../../testing/testHelpers.js';
import { pathKeyOf } from '../../../shared/pathKey.js';
import { resetReported } from '../../../shared/reportOnce.js';
import { MetaEditor } from './MetaEditor.js';

afterEach(() => {
	resetReported();
	vi.restoreAllMocks();
});

const ENTRIES = [
	{ key: 'owner', value: 'ann' },
	{ key: 'url', value: 'http://x/y' },
];

function setup(extra: Partial<React.ComponentProps<typeof MetaEditor>> = {}) {
	const onAction = vi.fn().mockResolvedValue(undefined);
	render(
		<MetaEditor
			entries={ENTRIES}
			setAction="setMeta"
			removeAction="removeMeta"
			params={{ id: 't1' }}
			onAction={onAction}
			{...extra}
		/>
	);
	return onAction;
}

/** The labels on screen, in order. */
function labels(): (string | null)[] {
	return [...document.querySelectorAll('[data-kind="meta-label"]')].map(node => node.textContent);
}

function follows(first: Element, second: Element): boolean {
	return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

describe('MetaEditor', () => {
	it('lists one labelled row per entry, with a copy button and the edit and remove controls', () => {
		setup();

		expect(labels()).toEqual(['Owner', 'Url']);
		const rows = screen.getAllByTestId('meta-row');
		expect(rows).toHaveLength(2);
		expect(rows[0]).toHaveTextContent('ann');
		for (const name of ['Copy value of owner', 'Edit value of owner', 'Remove owner']) {
			expect(within(rows[0]!).getByRole('button', { name })).toBeInTheDocument();
		}
	});

	it('shows the empty text when there is nothing and no way to add', () => {
		render(<MetaEditor entries={[]} emptyText="No metadata" />);

		expect(screen.getByText('No metadata')).toBeInTheDocument();
	});

	it('is read-only without actions or with readOnly: copy only, no input', () => {
		render(<MetaEditor entries={ENTRIES} readOnly setAction="s" removeAction="r" />);

		expect(screen.getAllByRole('button').map(b => b.getAttribute('aria-label'))).toEqual([
			'Copy value of owner',
			'Copy value of url',
		]);
		expect(screen.queryByRole('textbox')).toBeNull();
		expect(screen.getAllByTestId('meta-row')).toHaveLength(2);
	});

	it('copies the whole value, never a cut one', async () => {
		const user = userEvent.setup();
		const sha = '0123456789abcdef0123456789abcdef01234567';
		setup({ entries: [{ key: 'commit', value: sha }] });

		await user.click(screen.getByRole('button', { name: 'Copy value of commit' }));

		expect(await window.navigator.clipboard.readText()).toBe(sha);
		expect(screen.getByTestId('meta-row')).toHaveTextContent(sha);
	});

	it('says "empty" for an empty value and offers nothing to copy', () => {
		setup({ entries: [{ key: 'owner', value: '' }] });

		expect(screen.getByTestId('meta-row')).toHaveTextContent('empty');
		expect(screen.queryByRole('button', { name: 'Copy value of owner' })).toBeNull();
	});

	it('clicking a chip opens the popover on its value; Enter saves with the key and value in the body and closes', async () => {
		const user = userEvent.setup();
		const onAction = setup();

		await user.click(screen.getByRole('button', { name: 'Edit value of owner' }));
		const field = screen.getByRole('textbox', { name: 'Value of owner' });
		expect(screen.getByRole('dialog', { name: 'Edit owner' })).toContainElement(field);
		expect(field).toHaveFocus();
		expect(field).toHaveValue('ann');
		await user.clear(field);
		await user.type(field, 'bob{Enter}');

		await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
		expect(onAction).toHaveBeenCalledWith('setMeta', { id: 't1' }, { body: { key: 'owner', value: 'bob' } });
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});

	it('uses keyParam and valueParam as the body names', async () => {
		const user = userEvent.setup();
		const onAction = setup({ keyParam: 'name', valueParam: 'text' });

		await user.click(screen.getByRole('button', { name: 'Edit value of owner' }));
		await user.type(screen.getByRole('textbox', { name: 'Value of owner' }), '!{Enter}');

		await waitFor(() =>
			expect(onAction).toHaveBeenCalledWith('setMeta', { id: 't1' }, { body: { name: 'owner', text: 'ann!' } })
		);
	});

	it('Escape closes without a call and keeps the old value', async () => {
		const user = userEvent.setup();
		const onAction = setup();

		await user.click(screen.getByRole('button', { name: 'Edit value of owner' }));
		await user.type(screen.getByRole('textbox', { name: 'Value of owner' }), 'zzz{Escape}');

		expect(onAction).not.toHaveBeenCalled();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.getAllByTestId('meta-row')[0]).toHaveTextContent('ann');
		expect(screen.getAllByTestId('meta-row')[0]).not.toHaveTextContent('zzz');
	});

	it('does not call when the value is unchanged', async () => {
		const user = userEvent.setup();
		const onAction = setup();

		await user.click(screen.getByRole('button', { name: 'Edit value of owner' }));
		await user.keyboard('{Enter}');

		expect(onAction).not.toHaveBeenCalled();
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('saves once when Enter is pressed twice', async () => {
		const user = userEvent.setup();
		const gate = deferred<undefined>();
		const onAction = vi.fn().mockReturnValue(gate.promise);
		setup({ onAction });
		await user.click(screen.getByRole('button', { name: 'Edit value of owner' }));
		await user.type(screen.getByRole('textbox', { name: 'Value of owner' }), 'x{Enter}{Enter}');
		gate.resolve(undefined);

		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(onAction).toHaveBeenCalledTimes(1);
	});

	it('keeps the popover open with a message when the save fails', async () => {
		const user = userEvent.setup();
		const onAction = vi.fn().mockResolvedValue({ error: 'bad', status: 400 });
		setup({ onAction });

		await user.click(screen.getByRole('button', { name: 'Edit value of owner' }));
		await user.type(screen.getByRole('textbox', { name: 'Value of owner' }), 'x{Enter}');

		expect(await screen.findByRole('alert')).toHaveTextContent(/not saved/i);
		expect(screen.getByRole('textbox', { name: 'Value of owner' })).toHaveValue('annx');
	});

	it('removes a key with the key in the params and its base64url key', async () => {
		const user = userEvent.setup();
		const onAction = setup();

		await user.click(screen.getByRole('button', { name: 'Remove owner' }));

		expect(onAction).toHaveBeenCalledWith('removeMeta', { id: 't1', key: 'owner', keyKey: pathKeyOf('owner') });
	});

	it('names the key param after keyParam', async () => {
		const user = userEvent.setup();
		const onAction = setup({ keyParam: 'name' });

		await user.click(screen.getByRole('button', { name: 'Remove owner' }));

		expect(onAction).toHaveBeenCalledWith('removeMeta', { id: 't1', name: 'owner', nameKey: pathKeyOf('owner') });
	});

	it('shows every ungrouped key at once, however many', () => {
		setup({ entries: ['a', 'b', 'c', 'd', 'e'].map(key => ({ key, value: key })) });

		expect(screen.getAllByTestId('meta-row')).toHaveLength(5);
	});

	it('adds a property: "+ Add" opens the popover, Enter in the key goes to the value, Enter saves with a body and closes', async () => {
		const user = userEvent.setup();
		const onAction = setup();

		await user.click(screen.getByRole('button', { name: 'Add property' }));
		const key = screen.getByRole('combobox', { name: 'New property key' });
		expect(key).toHaveFocus();
		await user.type(key, 'env{Enter}');
		const value = screen.getByRole('textbox', { name: 'New property value' });
		expect(value).toHaveFocus();
		await user.type(value, 'prod{Enter}');

		await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
		expect(onAction).toHaveBeenCalledWith('setMeta', { id: 't1' }, { body: { key: 'env', value: 'prod' } });
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});

	it('has an Add button in the popover that saves too', async () => {
		const user = userEvent.setup();
		const onAction = setup();

		await user.click(screen.getByRole('button', { name: 'Add property' }));
		await user.type(screen.getByRole('combobox', { name: 'New property key' }), 'env');
		await user.type(screen.getByRole('textbox', { name: 'New property value' }), 'prod');
		await user.click(screen.getByRole('button', { name: 'Save property' }));

		await waitFor(() =>
			expect(onAction).toHaveBeenCalledWith('setMeta', { id: 't1' }, { body: { key: 'env', value: 'prod' } })
		);
	});

	it('refuses an empty key and an existing key with a message and no call', async () => {
		const user = userEvent.setup();
		const onAction = setup();

		await user.click(screen.getByRole('button', { name: 'Add property' }));
		await user.click(screen.getByRole('button', { name: 'Save property' }));
		expect(screen.getByRole('alert')).toHaveTextContent('Enter a key first');
		await user.type(screen.getByRole('combobox', { name: 'New property key' }), 'OWNER');
		await user.click(screen.getByRole('button', { name: 'Save property' }));
		expect(screen.getByRole('alert')).toHaveTextContent('already exists');

		expect(onAction).not.toHaveBeenCalled();
	});

	it('Escape closes the add popover and puts the focus back on "+ Add"', async () => {
		const user = userEvent.setup();
		setup();

		await user.click(screen.getByRole('button', { name: 'Add property' }));
		await user.keyboard('{Escape}');

		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.getByRole('button', { name: 'Add property' })).toHaveFocus();
	});

	it('offers the known keys BELOW the key input, minus the keys already used; picking one goes to the value', async () => {
		const user = userEvent.setup();
		setup({ keySuggestions: ['owner', 'env', 'team'] });

		await user.click(screen.getByRole('button', { name: 'Add property' }));
		const key = screen.getByRole('combobox', { name: 'New property key' });
		const list = screen.getByRole('listbox', { name: 'Property keys' });

		expect(follows(key, list)).toBe(true);
		expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['env', 'team']);
		await user.click(screen.getByRole('option', { name: 'team' }));
		expect(key).toHaveValue('team');
		expect(screen.getByRole('textbox', { name: 'New property value' })).toHaveFocus();
	});

	it('filters the key suggestions as you type, keeping the typed text visible', async () => {
		const user = userEvent.setup();
		setup({ keySuggestions: ['env', 'team'] });

		await user.click(screen.getByRole('button', { name: 'Add property' }));
		const key = screen.getByRole('combobox', { name: 'New property key' });
		await user.type(key, 'te');

		expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['team']);
		expect(key).toHaveValue('te');
	});

	it('waits while an action runs: the controls cannot be clicked', async () => {
		const gate = deferred<undefined>();
		const user = userEvent.setup();
		setup({ onAction: vi.fn().mockReturnValue(gate.promise) });

		await user.click(screen.getByRole('button', { name: 'Remove owner' }));

		expect(screen.getByRole('button', { name: 'Edit value of owner' })).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Add property' })).toBeDisabled();
		gate.resolve(undefined);
		await waitFor(() => expect(screen.getByRole('button', { name: 'Add property' })).toBeEnabled());
	});
});

describe('MetaEditor: focus after an add (the popover closes by design)', () => {
	it('closes after a successful add and puts the focus back on "+ Add property", so the keyboard goes on from there', async () => {
		const user = userEvent.setup();
		const onAction = setup();

		await user.click(screen.getByRole('button', { name: 'Add property' }));
		await user.type(screen.getByRole('combobox', { name: 'New property key' }), 'env');
		await user.type(screen.getByRole('textbox', { name: 'New property value' }), 'prod{Enter}');

		await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(screen.getByRole('button', { name: 'Add property' })).toHaveFocus();
	});

	it('stays open on a failure, with the typed text', async () => {
		const user = userEvent.setup();
		const onAction = setup({});
		onAction.mockResolvedValue({ error: 'refused', status: 400 });

		await user.click(screen.getByRole('button', { name: 'Add property' }));
		await user.type(screen.getByRole('combobox', { name: 'New property key' }), 'env');
		await user.type(screen.getByRole('textbox', { name: 'New property value' }), 'prod{Enter}');

		await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
		expect(screen.getByRole('dialog')).toBeInTheDocument();
		expect(screen.getByRole('textbox', { name: 'New property value' })).toHaveValue('prod');
	});
});

describe('MetaEditor: keys sharing a camelCase prefix', () => {
	const FACTORY = [
		{ key: 'requester', value: 'ann' },
		{ key: 'factoryRun', value: 'r1' },
		{ key: 'factoryIntegrationCommit', value: 'abc' },
	];
	const group = () => screen.getByRole('button', { name: /^Factory/ });

	it('folds them under the prefix, with the count; the others stay in view', async () => {
		const user = userEvent.setup();
		setup({ entries: FACTORY });

		expect(labels()).toEqual(['Requester']);
		expect(group()).toHaveAttribute('aria-expanded', 'false');
		expect(screen.getByTestId('meta-editor')).toHaveTextContent('Factory2');
		await user.click(group());

		expect(labels()).toEqual(['Requester', 'Run', 'Integration commit']);
	});

	it('edits and removes a grouped key by its full name', async () => {
		const user = userEvent.setup();
		const onAction = setup({ entries: FACTORY });
		await user.click(group());

		await user.click(screen.getByRole('button', { name: 'Edit value of factoryRun' }));
		await user.type(screen.getByRole('textbox', { name: 'Value of factoryRun' }), '2{Enter}');
		await waitFor(() =>
			expect(onAction).toHaveBeenCalledWith('setMeta', { id: 't1' }, { body: { key: 'factoryRun', value: 'r12' } })
		);
		await user.click(screen.getByRole('button', { name: 'Remove factoryRun' }));

		expect(onAction).toHaveBeenLastCalledWith('removeMeta', {
			id: 't1',
			key: 'factoryRun',
			keyKey: pathKeyOf('factoryRun'),
		});
	});

	it('opens the group of a key that was just added', async () => {
		const user = userEvent.setup();
		const props = { setAction: 'setMeta', onAction: vi.fn().mockResolvedValue(undefined) };
		const view = render(<MetaEditor {...props} entries={FACTORY} />);

		await user.click(screen.getByRole('button', { name: 'Add property' }));
		await user.type(screen.getByRole('combobox', { name: 'New property key' }), 'factoryClosing');
		await user.type(screen.getByRole('textbox', { name: 'New property value' }), 'yes{Enter}');
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		view.rerender(<MetaEditor {...props} entries={[...FACTORY, { key: 'factoryClosing', value: 'yes' }]} />);

		expect(group()).toHaveAttribute('aria-expanded', 'true');
		expect(screen.getByText('Closing')).toBeInTheDocument();
	});

	it('keeps the typed draft when a reload adds keys before the edited one and forms a new group', async () => {
		const user = userEvent.setup();
		const props = { setAction: 'setMeta', onAction: vi.fn() };
		const view = render(<MetaEditor {...props} entries={[{ key: 'owner', value: 'ann' }]} />);
		await user.click(screen.getByRole('button', { name: 'Edit value of owner' }));
		await user.type(screen.getByRole('textbox', { name: 'Value of owner' }), 'x');

		view.rerender(
			<MetaEditor {...props} entries={[...FACTORY, { key: 'owner', value: 'ann' }]} />
		);

		expect(screen.getByRole('textbox', { name: 'Value of owner' })).toHaveValue('annx');
	});
});

describe('MetaEditor while a value changes elsewhere (live reload)', () => {
	const props = { setAction: 'setMeta', removeAction: 'removeMeta', onAction: vi.fn() };
	const owner = (value: string) => [{ key: 'owner', value }];

	it('an untouched value follows, a typed one is kept and the user is told', async () => {
		const user = userEvent.setup();
		const view = render(<MetaEditor {...props} entries={owner('ann')} />);
		await user.click(screen.getByRole('button', { name: 'Edit value of owner' }));

		view.rerender(<MetaEditor {...props} entries={owner('bob')} />);
		const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Value of owner' });
		expect(field.value).toBe('bob');

		await user.type(field, 'by');
		view.rerender(<MetaEditor {...props} entries={owner('carl')} />);

		expect(field.value).toBe('bobby');
		expect(screen.getByText(/changed elsewhere/)).toBeTruthy();
	});
});
