# migrating/worker

The background worker.

- `migrationWorker.ts`: moves tasks at the allowed pace
- `moveRate.ts`: cost and pace of moves
- `migrationState.ts`: state and control files
- `workerLock.ts`: one worker per project
- `workerFiles.ts`: file interface of state and lock
- `nodeWorkerFiles.ts`: its node implementation
