# context

Builds the context of a use case: storage, resolved config, project identity.

- `context.ts`: the `TaskServiceContext` type
- `openContext.ts`: opens a project with the storage its config selects
- `lazyBackend.ts`: backend created at its first call
- `keyResolution.ts`: `KEY-n` task references
- `taskHolder.ts`: which project really holds the tasks of a `remote` one
