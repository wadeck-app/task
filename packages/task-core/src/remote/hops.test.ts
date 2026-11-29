import { DEFAULT_MAX_HOPS, checkMaxHops, currentHops, hopLimitMessage, nextHops, runAtHops } from './hops.js';

describe('the hop counter', () => {
	it('is 0 outside a served request, so a direct client sends 1', () => {
		expect(currentHops()).toBe(0);
		expect(nextHops()).toBe(1);
	});

	it('carries the hops of the request being served to every call made inside it, awaits and timers included', async () => {
		const seen = await runAtHops(3, async () => {
			await Promise.resolve();
			await new Promise(resolve => setTimeout(resolve, 1));
			return [currentHops(), nextHops()];
		});

		expect(seen).toEqual([3, 4]);
		expect(currentHops()).toBe(0);
	});

	it('keeps two requests in flight apart', async () => {
		const run = (hops: number, ms: number) =>
			runAtHops(hops, async () => {
				await new Promise(resolve => setTimeout(resolve, ms));
				return currentHops();
			});

		expect(await Promise.all([run(1, 5), run(2, 1)])).toEqual([1, 2]);
	});

	it('the limit is a whole number of at least 1, anything else says what is expected', () => {
		expect(checkMaxHops(DEFAULT_MAX_HOPS)).toBe(5);
		expect(checkMaxHops(1)).toBe(1);
		for (const bad of [0, -2, 1.5, '3', undefined, Number.NaN]) {
			expect(checkMaxHops(bad)).toEqual(expect.stringContaining('whole number of at least 1'));
		}
	});

	it('the message names the count, the limit and where it applies', () => {
		expect(hopLimitMessage(6, 5, 'this server')).toBe(
			'this request crossed 6 task servers; this server allows 5 (header X-Task-Hops)'
		);
	});
});
