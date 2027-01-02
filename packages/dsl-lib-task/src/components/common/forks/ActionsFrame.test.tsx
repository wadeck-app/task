import { AbExperiments, HeaderActionsProvider, HeaderActionsSlot } from '@wadeck-app/dsl-ui';
import { fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ActionsFrame } from './ActionsFrame.js';
import { ControlButton } from './ControlButton.js';
import { SidebarActions } from './SidebarActions.js';

const CHOICE = 'ab.task-page-actions';

const parts = (
	<ActionsFrame
		width="wide"
		titleItems={<h1>Title</h1>}
		headerItems={<p>TASK-1 opened</p>}
		actionItems={<ControlButton label="Delete" icon="trash" variant="danger" />}
		items={<SidebarActions items={<p>properties</p>} />}
	/>
);

function renderPage({ enabled = true }: { enabled?: boolean } = {}) {
	return render(
		<AbExperiments enabled={enabled}>
			<HeaderActionsProvider>
				<HeaderActionsSlot />
				<div data-testid="page">{parts}</div>
			</HeaderActionsProvider>
		</AbExperiments>
	);
}

const slot = () => screen.getByTestId('header-actions-slot');
const titleRow = () => screen.getByTestId('task-title-row');
const lineRow = () => screen.getByTestId('task-line-row');
const page = () => screen.getByTestId('page');
const deleteIn = (node: HTMLElement) => within(node).queryByRole('button', { name: /^Delete/ });
const widthIn = (node: HTMLElement) => within(node).queryByRole('button', { name: /full width|standard width/i });

describe('ActionsFrame: where the page actions are', () => {
	beforeEach(() => window.localStorage.clear());
	afterEach(() => window.localStorage.clear());

	it('by default puts Delete and the width button together in the breadcrumb row', () => {
		renderPage();

		expect(deleteIn(slot())).not.toBeNull();
		expect(widthIn(slot())).not.toBeNull();
		expect(deleteIn(page())).toBeNull();
		expect(widthIn(page())).toBeNull();
	});

	it('ignores a stored choice where experiments are off', () => {
		window.localStorage.setItem(CHOICE, 'title');
		renderPage({ enabled: false });

		expect(deleteIn(slot())).not.toBeNull();
		expect(deleteIn(page())).toBeNull();
	});

	it('keeps the actions in the title row when the shell has no header slot', () => {
		render(parts);

		expect(deleteIn(titleRow())).not.toBeNull();
		expect(widthIn(titleRow())).not.toBeNull();
		expect(titleRow()).toHaveClass('sticky');
	});

	it('title: in a sticky title row', () => {
		window.localStorage.setItem(CHOICE, 'title');
		renderPage();

		expect(titleRow()).toHaveClass('sticky');
		expect(deleteIn(titleRow())).not.toBeNull();
		expect(widthIn(titleRow())).not.toBeNull();
		expect(deleteIn(slot())).toBeNull();
	});

	it('line: small icon buttons in a sticky header line', () => {
		window.localStorage.setItem(CHOICE, 'line');
		renderPage();

		expect(lineRow()).toHaveClass('sticky');
		expect(titleRow()).not.toHaveClass('sticky');
		expect(deleteIn(lineRow())).toHaveAccessibleName('Delete');
		expect(deleteIn(lineRow())).not.toHaveTextContent('Delete');
		expect(widthIn(lineRow())).not.toBeNull();
	});

	it('menu: behind one "..." button in a sticky title row', () => {
		window.localStorage.setItem(CHOICE, 'menu');
		renderPage();

		expect(titleRow()).toHaveClass('sticky');
		expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();

		fireEvent.click(within(titleRow()).getByRole('button', { name: 'Page actions' }));

		expect(screen.getByRole('button', { name: /^Delete/ })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Use the full width' })).toBeInTheDocument();
	});

	it('side: above the properties, which scroll on their own', () => {
		window.localStorage.setItem(CHOICE, 'side');
		renderPage();

		const side = screen.getByTestId('task-sidebar');
		expect(deleteIn(side)).not.toBeNull();
		expect(widthIn(side)).not.toBeNull();
		const scroller = screen.getByTestId('task-sidebar-scroll');
		expect(scroller.className).toContain('lg:overflow-y-auto');
		// The actions are outside the scrolling part: they never move.
		expect(deleteIn(scroller)).toBeNull();
		expect(within(scroller).getByText('properties')).toBeInTheDocument();
	});

	it('the sidebar does not scroll on its own in the other variants', () => {
		renderPage();

		expect(screen.getByTestId('task-sidebar-scroll').className).not.toContain('overflow');
	});

	it('goes to the full width and remembers it', () => {
		renderPage();

		fireEvent.click(widthIn(slot())!);

		expect(screen.getByTestId('width-frame')).toHaveAttribute('data-width', 'full');
		expect(widthIn(slot())).toHaveAccessibleName('Use the standard width');
		expect(window.localStorage.getItem('task.page.width')).toBe('full');

		fireEvent.click(widthIn(slot())!);

		expect(screen.getByTestId('width-frame')).toHaveAttribute('data-width', 'wide');
		expect(window.localStorage.getItem('task.page.width')).toBeNull();
	});

	it('offers the five placements in the shared dock', () => {
		renderPage();

		for (const name of ['Breadcrumb row', 'Title row', 'Header line icons', 'Overflow menu', 'Sidebar']) {
			expect(screen.getByRole('button', { name: new RegExp(`^${name}`) })).toBeInTheDocument();
		}
	});
});
