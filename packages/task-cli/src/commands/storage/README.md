# storage

- `StorageCommand.ts`: `storage show|check|help`
- `MigrateCommand.ts`: `migrate`
- `MigrateStorageCommands.ts`: `storage migrate <sub>`, including the internal `worker`
- `DistributedCommands.ts`: `config sync`, `storage manifest`, where a write was applied

Tests without a source of the same name:

- `GitHubStorage.test.ts`, `GitLabStorage.test.ts`: the CLI entry over a fake forge
- `MigratingStorage.test.ts`: `show` / `check` of a migrating project
- `MigrateCommand.inPlace.test.ts`, `MigrateCommand.phase2.test.ts`: `migrate --in-place`, selection flags
- `MigrateStorageCommands.end.test.ts`: `finalize` and `abort`
