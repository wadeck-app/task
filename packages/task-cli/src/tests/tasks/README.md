# tasks

- `TaskIndex.test.ts`: version, help, main commands
- `TaskIndex.hierarchy.test.ts`: parents and children
- `TaskIndex.links.test.ts`: links and cycles
- `TaskIndex.danglingLinks.test.ts`: link to a vanished task
- `TaskIndex.idempotency.test.ts`: `new --idempotency-key`
- `TaskIndex.traversalIds.test.ts`: traversal-shaped ids
- `TaskIndex.unknownCommands.test.ts`: unknown commands
- `TaskIndex.dispose.test.ts`: the command context is released
