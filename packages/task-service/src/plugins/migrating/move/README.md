# migrating/move

Move of a task from current to new, safe across crashes.

- `taskMover.ts`: state machine of one move
- `engineSupport.ts`: shared by writes, moves and recovery
- `keyedMutex.ts`: one operation per task at a time
- `migrationJournal.ts`: write-ahead log and migration log
- `migrationRecovery.ts`: recovery of uncertain transactions
- `nodeWalFiles.ts`: file system of the journal
