import '@testing-library/jest-dom/vitest';
import { beforeEach } from 'vitest';
import { setTaskApi } from './taskApi.js';
import { fakeBoard } from './testHelpers.js';

// jsdom has no ResizeObserver, which the dsl-ui Tooltip card positioning needs as soon as a tooltip opens (hover or focus).
if (typeof globalThis.ResizeObserver === 'undefined') {
	globalThis.ResizeObserver = class {
		observe(): void {}
		unobserve(): void {}
		disconnect(): void {}
	};
}

// The board stream is the host's: the components meet a scripted fake here (the real client is tested in app-module-task).
beforeEach(() => {
	fakeBoard.reset();
	setTaskApi(fakeBoard.api);
});
