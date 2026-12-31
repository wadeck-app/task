# store

The local storage engine: task files and index on disk. Reached from other packages only through `createLocalBackend`. Tests sit next to their source.

- `TaskStore.ts`: task files, index and the rules on write
- `numbering.ts`: order of `KEY-n` numbers (pure)
- `projectNumbering.ts`: plan and run the numbering of a project
- `projectLock.ts`: write lock of a local project
- `writeLockError.ts`: lock failure, without Node imports
