# migrate/background

Adapter entries of the background migration.

- `migrationService.ts`: opens what start and worker need
- `migrationEnd.ts`: `finalize` and `abort`
- `workerLaunch.ts`: starts the detached worker process
