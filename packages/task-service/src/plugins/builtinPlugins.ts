// The built-in plugins, registered statically (the published CLI is one bundle: no dynamic import, design R11). The only file
// that imports the plugin folders; both adapters get the same list through task-service.
import { createPluginRegistry } from '../plugin-host/index.js';
import { githubPlugin } from './github/githubPlugin.js';
import { gitlabPlugin } from './gitlab/gitlabPlugin.js';
import { CORE_POINTS } from './kinds.js';
import type { TaskPluginKinds, TaskPluginRegistry } from './kinds.js';
import { migratingPlugin } from './migrating/migratingPlugin.js';
import { orderingPlugin } from './ordering/orderingPlugin.js';
import { localPlugin } from './local/localPlugin.js';
import { TRANSPORT_POINT } from './remote/transportPoint.js';

/** Every point of the built-in host: the core ones and those the plugins declare. */
export const BUILTIN_POINTS = [...CORE_POINTS, TRANSPORT_POINT];

/** A fresh registry holding the built-ins: strategies `local`, `github`, `gitlab` and `migrating`, ordering `priority-then-oldest`; the `transport` point of `remote` has no extension yet. Tests and hosts build their own instance. */
export function createBuiltinRegistry(): TaskPluginRegistry {
	return createPluginRegistry<TaskPluginKinds>(BUILTIN_POINTS, [
		{ ref: 'plugins.local.default', plugin: localPlugin, aliases: ['local'] },
		{ ref: 'plugins.github.default', plugin: githubPlugin, aliases: ['github'] },
		{ ref: 'plugins.gitlab.default', plugin: gitlabPlugin, aliases: ['gitlab'] },
		{ ref: 'plugins.migrating.default', plugin: migratingPlugin, aliases: ['migrating'] },
		{ ref: 'plugins.ordering.default', plugin: orderingPlugin, aliases: ['priority-then-oldest'] },
	]);
}
