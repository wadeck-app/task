# install

`task cli ...`: the installation of task itself.

- `CliSubcommands.ts`: dispatch of `task cli <sub>`
- `TaskCliCommand.ts`: version, self-check, rollback
- `AppCoreCommand.ts`: register, unregister
- `updateLog.ts`: `update --log`
- `workerProcess.ts`: detached launch of the migration worker and of the background update
- `actorDefinition.ts`: defines the `machine` actor `task`, the only place that runs `machine`
- `actorSetup.ts`: the manual commands defining that actor
- `currentVersion.test.ts`: source version fallback of `TaskCliCommand.ts`
