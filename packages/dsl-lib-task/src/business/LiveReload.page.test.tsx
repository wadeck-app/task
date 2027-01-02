// A real page of dsl-renderer (the shell's runner) with its own `$refresh`: a change of the stream version reads the sources
// again, and what the user is typing survives it.
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRegistry, GenericPageRunner } from '@wadeck-app/dsl-renderer';
import type { SourceType, SourceTypes } from '@wadeck-app/dsl-renderer';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { createTaskLibEntries } from '../index.js';

const PAGE = `
$sources:
    detail:
        $type: http
    boardless:
        $type: http
    changeEvents:
        $type: sse
$type: task:WidthFrame
items:
    - $type: task:LiveReload
      projectParam: p1
      sources: [detail]
      events: $sources.changeEvents
      failure: $sourceErrors.changeEvents
      onRefresh: $ctx.$refresh
    - $type: task:InlineText
      ariaLabel: Title
      value: $sources.detail.title
      action: setText
      valueParam: title
    - $type: task:InlineText
      ariaLabel: Description
      multiline: true
      value: $sources.detail.description
      action: setText
      valueParam: description
    - $type: task:CommentComposer
      action: addComment
$actions:
    setText:
        $type: fake
    addComment:
        $type: fake
`;

describe('a live page', () => {
	it('reads the named source again on a new version and keeps what the user is typing', async () => {
		const user = userEvent.setup();
		const reads: Record<string, number> = {};
		let answer = { title: 'Old title', description: 'Old description' };
		let push: (version: string) => void = () => {};
		const descriptor = { specKeys: [], validate: () => [], typeOf: () => ({ typeExpr: 'unknown' }) };
		const http: SourceType = {
			...descriptor,
			subscribe(_spec, _params, emit) {
				reads['http'] = (reads['http'] ?? 0) + 1;
				emit.loading();
				const value = answer;
				queueMicrotask(() => emit.data(value));
				return () => {};
			},
		};
		const sse: SourceType = {
			...descriptor,
			subscribe(_spec, _params, emit) {
				const lines: string[] = [];
				push = version => {
					lines.push(JSON.stringify({ version }));
					emit.data({ lines: [...lines], connected: true, generation: 1 });
				};
				emit.data({ lines: [], connected: true, generation: 1 });
				return () => {};
			},
		};
		const sourceTypes: SourceTypes = { http, sse };
		const registry = createRegistry(
			createTaskLibEntries({ routeBase: '/modules/task' }).map(entry => ({ ...entry, name: `task:${entry.name}` }))
		);
		vi.spyOn(console, 'error').mockImplementation(() => {});

		render(
			<MemoryRouter>
				<GenericPageRunner yamlText={PAGE} registry={registry} sourceTypes={sourceTypes} />
			</MemoryRouter>
		);
		await screen.findByText('Old title');
		await act(async () => push('a'));
		expect(reads['http']).toBe(3);

		await user.click(screen.getByRole('button', { name: 'Edit Title' }));
		await user.type(screen.getByRole('textbox', { name: 'Title' }), ' mine');
		const composer = screen.getByRole<HTMLTextAreaElement>('textbox', { name: /comment/i });
		await user.type(composer, 'half a comment');

		answer = { title: 'Their title', description: 'Their description' };
		await act(async () => push('b'));

		expect(await screen.findByText('Their description')).toBeTruthy();
		// Only `detail` was read again, not every source of the page.
		expect(reads['http']).toBe(4);
		expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe('Old title mine');
		expect(composer.isConnected).toBe(true);
		expect(composer.value).toBe('half a comment');
	});
});
