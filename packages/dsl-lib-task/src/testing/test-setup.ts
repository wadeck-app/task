import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { fakeBoard } from './testHelpers.js';

// jsdom has no ResizeObserver, which the dsl-ui Tooltip card positioning needs as soon as a tooltip opens (hover or focus).
if (typeof globalThis.ResizeObserver === 'undefined') {
	globalThis.ResizeObserver = class {
		observe(): void {}
		unobserve(): void {}
		disconnect(): void {}
	};
}

// The module cache is shared between files (vitest.config.ts), so testing-library's own auto cleanup, registered at its first
// import, would only cover the first file of a worker.
afterEach(() => {
	cleanup();
	vi.useRealTimers();
	window.localStorage.clear();
});

// The board stream is the view's source: the fake page (testBoardHost) feeds the components from this scripted one.
beforeEach(() => {
	fakeBoard.reset();
});
