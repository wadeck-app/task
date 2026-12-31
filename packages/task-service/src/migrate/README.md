# migrate

Copy of tasks between two backends through the async port.

- `migrateTypes.ts`: endpoints, options, plan, losses
- `migrateErrors.ts`: refusals to start and damaged state
- `migrate.testkit.ts`: fixtures of the migration tests
- `plan/`: what will be copied and what is lost
- `run/`: writes, verification, journal
- `background/`: background migration of a `migrating` project
