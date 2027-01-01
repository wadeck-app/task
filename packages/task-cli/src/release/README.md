# release

Updater and publish checks.

- `TaskBundleName.ts`: basename of the shipped bundle
- `selfCheckCommand.ts`: command the updater runs after an install
- `updateStateWording.ts`: wording of an interrupted install
- `isolatedCliEnv.ts`: test helper, the only way a test spawns the CLI or updater bundle
- `fakeNpmRegistry.ts`: test helper, loopback npm registry
- `binShim.unit.test.ts`, `binShim.platformPackage.integration.test.ts`: the bin shim
- `launcher.missingCli.integration.test.ts`: shim without `task.cjs`
- `updater.interrupted.integration.test.ts`: `npm install -g` killed halfway
- `publishWorkflow.test.ts`: structure of the publish workflow
- `configDirParity.test.ts`: same config dir as shared-cli
- `isolatedCliEnv.test.ts`, `selfCheckCommand.test.ts`: tests of their source
