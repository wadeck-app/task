# migrate/run

Executes a plan. The `migrate*.test.ts` files without a source of the same name test `migrateRun.ts`.

- `migrateRun.ts`: migration between any two backends
- `migrateProjects.ts`: migration between two registered projects
- `migrateInPlace.ts`: same project, new storage
- `migrateJournal.ts`: journal and lock in the target data folder
- `migrateVerify.ts`: reads the target back and compares
- `taskCopier.ts`: copy of one task, for the `migrating` storage
