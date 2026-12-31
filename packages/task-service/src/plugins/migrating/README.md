# migrating

Wrapper over a `current` and a `new` storage. Names no kind of storage.

- `migratingPlugin.ts`: plugin declaration
- `migrationApi.ts`: what the plugin offers the service
- `migrationToolkit.ts`: what start and worker need from an opened storage
- `testHelpers.ts`: fixtures over several pairs of sides
- `backend/`: the port while both sides hold tasks
- `routing/`: which side holds which task
- `move/`: move of one task, log, recovery
- `worker/`: background worker and its files
- `control/`: start, pause, finalize, abort
- `contractMatrix/`: helpers of the contract tests
- `finishMatrix/`: helpers of the finalize and abort tests
