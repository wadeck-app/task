# task-core/src

Storage package of task: the `TaskBackend` port, its local implementation and the rules every storage shares. `index.ts` is the public entry. Tests sit next to their source.

- `index.ts`: public barrel of the package
- `errors.ts`: task not found, ambiguous prefix, conflict
- `formatDuration.ts`: duration text for messages
- `backend/`: the async port and the local backend
- `contract/`: contract suites every backend passes
- `store/`: the synchronous local store, numbering, write lock
- `tasks/`: pure rules on fields, comments, attachments, trees
- `operations/`: catalogue of storage operations, runner, stamps, idempotency key
- `config/`: config loading and editing, type validation
- `holder/`: the process behind a claim
- `distribution/`: actor message wire format and outcomes
