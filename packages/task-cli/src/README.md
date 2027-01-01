# task-cli/src

The `task` binary, the updater and the actor. The bundle entries and the files that locate themselves stay at this level. Tests sit next to their source.

- `TaskIndex.ts`: CLI entry, `runTaskCommand` dispatch
- `task-updater-entry.ts`: entry of `task-updater.cjs`, imports no task runtime
- `version.ts`: version of the running build
- `appModuleManifest.ts`: finds the packaged app-module manifest from the folder of the running code (never move it)
- `cli/`: argument parsing, output, process helpers
- `commands/`: one handler per command
- `appcore/`: app-core registration and queue events declaration
- `actor/`: `task-actor.cjs`
- `release/`: updater and publish checks
- `tests/`: CLI tests across several folders
