# spawn

Real child processes on a throwaway registry.

- `TaskIndex.spawn.test.ts`: `cli self-check`
- `TaskIndex.integration.test.ts`: the updater entry
- `TaskIndex.devBuild.integration.test.ts`: dev build never updates the global install
- `TaskIndex.claim.spawn.test.ts`: leased assignee across processes
- `TaskIndex.next.spawn.test.ts`: `list --available` and `next`
- `TaskIndex.next.concurrent.spawn.test.ts`: two `next` at once
- `TaskIndex.migrate.spawn.test.ts`: `storage migrate` with the detached worker
- `TaskIndex.largeOutput.spawn.test.ts`: output larger than a pipe buffer
