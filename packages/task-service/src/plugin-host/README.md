# plugin-host

Extractable plugin mechanism: imports only its own files and `node:`.

- `index.ts`: public entry of the seam
- `Plugin.ts`: the plugin contract
- `PluginRegistry.ts`: in-process registry
- `extensionPoint.ts`: a slot with a contract
- `resolveSlot.ts`: resolves a `{ type, options }` config slot
- `createInstance.ts`: instance lifecycle
- `pluginContract.testkit.ts`: fixture plugins for tests
