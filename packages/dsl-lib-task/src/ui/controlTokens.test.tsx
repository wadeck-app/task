import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTROL_H } from './forks/tokens.js';

const SRC = path.resolve(import.meta.dirname, '..');

/** Components whose controls can sit in one row: they all draw their controls from ui/forks/tokens. */
const TOKENIZED = [
	'components/forks/ActivityFeed.tsx',
	'components/forks/InlineText.tsx',
	'components/forks/LabelCombobox.tsx',
	'components/forks/MetaEditor.tsx',
	'components/forks/PropertyPopover.tsx',
	'components/forks/StatusSelect.tsx',
	'components/forks/TaskChecklist.tsx',
	'components/forks/Caption.tsx',
	'components/forks/ControlButton.tsx',
	'components/forks/TaskPicker.tsx',
	'components/forks/TaskList.tsx',
	'tasklist/forks/FacetFilter.tsx',
	'tasklist/forks/ProjectFilter.tsx',
	'tasklist/forks/TaskListTable.tsx',
	'ui/forks/ChipField.tsx',
	'ui/forks/EditorDialog.tsx',
	'ui/forks/SuggestBox.tsx',
];

function source(file: string): string {
	return fs.readFileSync(path.join(SRC, file), 'utf8');
}

/** Every class-like token of a source text. */
function classTokens(text: string): string[] {
	return text.match(/[a-z][a-z0-9:[\]()/.,%-]*/g) ?? [];
}

describe('control tokens', () => {
	it('define one control height, h-8', () => {
		expect(CONTROL_H).toBe('h-8');
	});

	// Directly, or through a block that does (ChipField, SuggestBox, PropertyPopover).
	it.each(TOKENIZED)('%s draws its controls from ui/forks/tokens', file => {
		expect(source(file)).toMatch(/from '[./]*(ui\/)?(forks\/)?(tokens|ChipField|SuggestBox|PropertyPopover)\.js'/);
	});

	it.each(TOKENIZED)('%s hard-codes no control height other than the token', file => {
		const bad = classTokens(source(file)).filter(token =>
			/^(max-sm:|sm:|md:|lg:)?(min-)?h-(6|7|9|10|11|12)$/.test(token)
		);
		expect(bad).toEqual([]);
	});

	it.each(TOKENIZED)('%s keeps the rhythm: gap-2 between controls and gap-4 between blocks, nothing else', file => {
		const bad = classTokens(source(file)).filter(token => /^gap-(?!2$|4$|0$)\S+$/.test(token));
		expect(bad).toEqual([]);
	});
});
