// Named setupTests so the dsl-renderer glue rules treat it as test code (it stands in for the shell's URL service).

import type { ReactNode } from 'react';
import { UrlParamContext } from '@wadeck-app/dsl-ui';
import type { UrlParamService } from '@wadeck-app/dsl-ui';

/**
 * Test double of the dsl-ui RouterProvider URL service over the jsdom address: same contract (`set` with `null` deletes, `remove`,
 * `replace` = no history entry, the history state kept), so a test can still set and read `window.location`.
 */
const service: UrlParamService = {
	get: key => new URLSearchParams(window.location.search).get(key),
	set: (key, value, opts) => {
		const next = new URLSearchParams(window.location.search);
		if (value === null) next.delete(key);
		else next.set(key, value);
		for (const removed of opts?.remove ?? []) next.delete(removed);
		const text = next.toString();
		const url = `${window.location.pathname}${text === '' ? '' : `?${text}`}${window.location.hash}`;
		if (opts?.replace === false) window.history.pushState(window.history.state, '', url);
		else window.history.replaceState(window.history.state, '', url);
	},
};

export function UrlParamTestProvider({ children }: { children: ReactNode }) {
	return <UrlParamContext.Provider value={service}>{children}</UrlParamContext.Provider>;
}
