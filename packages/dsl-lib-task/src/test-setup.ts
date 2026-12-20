import '@testing-library/jest-dom/vitest';

// jsdom has no ResizeObserver, which the dsl-ui Tooltip card positioning needs as soon as a tooltip opens (hover or focus).
if (typeof globalThis.ResizeObserver === 'undefined') {
	globalThis.ResizeObserver = class {
		observe(): void {}
		unobserve(): void {}
		disconnect(): void {}
	};
}
